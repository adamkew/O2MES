(library (mes factory inventory)
  (export opening-stock free-stock balance kit-shortages pick-kit replace-slice reserve-components
          restore-kit add-stock hold-stock release-reservations expired? next-expiry substitute-kit)
  (import (chezscheme) (mes factory model) (only (mes metamodel) valid-id?))

  ;; One physical lot may have reserved slices for different orders. FIFO
  ;; follows receipt order. No sequence or balance changes on a failed pick.
  (define (bucket lot sku owner qty)
    (row 'lot lot 'sku sku 'owner owner 'qty qty 'held #f 'away #f))
  (define (add-stock stock lot sku owner qty . expiry)
    (require! (and (valid-id? lot) (fixnum? qty) (<= 1 qty 1000000000)
                   (not (exists (lambda (b) (equal? lot (get b 'lot))) stock)))
              "invalid quantity or duplicate lot" lot)
    (let ([b (bucket lot sku owner qty)])
      (append stock (list (if (null? expiry) b
                             (put b 'expires (car expiry) 'expired #f))))))
  ;; Keep expired quantity on the ledger. Expiry is independent of recall,
  ;; counting and location, so clearing a hold cannot restore eligibility.
  (define (expired? b now)
    (and (assq 'expires b) (<= (get b 'expires) now)))
  (define (next-expiry stock)
    (fold-left (lambda (at b)
                 (if (and (assq 'expires b) (not (get b 'expired)))
                     (if at (min at (get b 'expires)) (get b 'expires)) at))
               #f stock))
  (define (opening-stock f)
    (fold-left (lambda (stock x)
                 (add-stock stock (cadr x) (caddr x) "" (cadddr x))) '() (stocks f)))
  (define (hold-stock stock lot)
    (require! (exists (lambda (b) (equal? lot (get b 'lot))) stock) "unknown inventory lot" lot)
    (map (lambda (b) (if (equal? lot (get b 'lot)) (put b 'held #t) b)) stock))
  (define (balance stock sku)
    (total (map (lambda (b) (if (equal? sku (get b 'sku)) (get b 'qty) 0)) stock)))
  (define (eligible? b sku owner)
    (and (not (and (assq 'expired b) (get b 'expired)))
         (not (get b 'held)) (not (get b 'away)) (positive? (get b 'qty)) (equal? sku (get b 'sku))
         (equal? owner (get b 'owner))))
  (define (free-stock stock sku owner)
    (total (map (lambda (b) (if (eligible? b sku owner) (get b 'qty) 0)) stock)))
  (define (kit f p qty owner)
    (map (lambda (n)
           (let ([item (product f (car n))])
             (list (car n) (* qty (cdr n)) (if (equal? "buy" (part-kind item)) "" owner))))
         (part-bom p)))
  (define (kit-shortages f stock p qty owner)
    (fold-right
      (lambda (need xs)
        (let ([missing (- (cadr need) (free-stock stock (car need) (caddr need)))])
          (if (positive? missing) (cons (cons (car need) missing) xs) xs)))
      '() (kit f p qty owner)))

  (define (take-slices stock sku n owner . matches)
    (let loop ([rest stock] [out '()] [slices '()] [n n])
      (cond
        [(zero? n) (values (append (reverse out) rest) (reverse slices))]
        [(null? rest) (error 'inventory "insufficient released quantity" sku n)]
        [(and (eligible? (car rest) sku owner) (or (null? matches) ((car matches) (car rest))))
         (let* ([b (car rest)] [old (get b 'qty)] [amount (min n old)])
           (loop (cdr rest) (cons (put b 'qty (- old amount)) out)
                 (cons (put b 'qty amount) slices) (- n amount)))]
        [else (loop (cdr rest) (cons (car rest) out) slices n)])))
  (define (reserve-components stock sku n owner . matches)
    (let-values ([(next slices) (apply take-slices stock sku n "" matches)])
      ;; Combine repeated reservations for the same owner and lot.
      (fold-left
        (lambda (xs b)
          (let ([old (find (lambda (x) (and (equal? (get b 'lot) (get x 'lot))
                                             (equal? owner (get x 'owner)))) xs)])
            (if old (subst-balance xs old (+ (get b 'qty) (get old 'qty)))
                (append xs (list (put b 'owner owner)))))) next slices)))
  (define (subst-balance stock old n)
    (map (lambda (x) (if (eq? old x) (put x 'qty n) x)) stock))
  ;; Release only the unconsumed component slices. Product receipts are
  ;; owned by the job even when a short close leaves a delivery deficit.
  (define (release-reservations stock owner deliverable)
    (define (release? b)
      (and (equal? (get b 'owner) owner) (not (equal? (get b 'sku) deliverable))))
    (fold-left
      (lambda (xs b)
        (let ([old (find (lambda (x) (and (equal? (get x 'lot) (get b 'lot))
                                          (equal? "" (get x 'owner)))) xs)])
          (if old (subst-balance xs old (+ (get old 'qty) (get b 'qty)))
              (append xs (list (put b 'owner ""))))))
      (remp release? stock) (filter release? stock)))
  (define (take-needs needs stock initial)
    (let loop ([needs needs] [stock stock] [out initial])
      (if (null? needs) (values stock out)
          (let-values ([(next slices) (apply take-slices stock (car needs))])
            (loop (cdr needs) next (append out slices))))))
  (define (pick-kit f stock p qty owner)
    (take-needs (kit f p qty owner) stock '()))

  ;; A permit applies once to one WIP lot and one exact supplier batch.
  ;; Reserve it before the other inputs. Never relabel the actual SKU.
  (define (substitute-kit f stock p qty owner required lot approver)
    (define needs (kit f p qty owner))
    (define target (assoc required needs))
    (define source (find (lambda (b) (equal? lot (get b 'lot))) stock))
    (require! (and target source (eligible? source (get source 'sku) "")
                   (<= (cadr target) (get source 'qty))
                   (not (assoc (get source 'sku) needs))
                   (member (list 'substitute required (get source 'sku) approver) (substitutions f)))
              "未授权的替代组合、审批人或替代批次不可用" required lot)
    (let ([amount (cadr target)])
      (take-needs (remq target needs) (subst-balance stock source (- (get source 'qty) amount))
                  (list (put source 'qty amount 'required required)))))
  ;; The replacement is an exact source, never a new FIFO allocation or
  ;; an implicit substitution. Restore only the remaining unconsumed slice.
  (define (replace-slice stock old source)
    (let ([b (find (lambda (x) (and (equal? source (get x 'lot))
                                    (eligible? x (get old 'sku) (get old 'owner)))) stock)])
      (require! (and b (not (equal? source (get old 'lot))) (>= (get b 'qty) (get old 'qty)))
                "换批要求同物料、同归属、足量且可用的另一来源" source)
      (values (restore-kit (subst-balance stock b (- (get b 'qty) (get old 'qty))) (list old))
              (put b 'qty (get old 'qty)))))
  (define (restore-kit stock slices)
    (fold-left
      (lambda (xs slice)
        (let ([old (find (lambda (x)
                           (and (equal? (get x 'lot) (get slice 'lot))
                                (equal? (get x 'owner) (get slice 'owner)))) xs)])
          (require! old "unknown issue")
          (subst-balance xs old (+ (get old 'qty) (get slice 'qty)))))
      stock slices)))
