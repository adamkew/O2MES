(library (mes factory flow)
  (export fresh emit record-activity find-row change drop-lot count-qty order-of lot-of op-of
          trial? plan! book book-with-versions adopt-wip imported-lot? choice-ready? divide stage stage-substitute stage-selection unstage manual-remainder consume new-lot child arrive
          gate-open? heat-load outstanding split-for-capacity clear-kit-scans segment-lot bind-usage stock-output)
  (import (mes factory activity) (chezscheme) (mes factory model) (mes factory demand) (mes factory inventory) (mes factory pieces) (mes factory selection) (only (mes factory assurance-state) lot-issue-blocker)
          (only (mes metamodel) valid-id?))

  ;; All state is persistent. The temporary event list belongs to the command
  ;; in progress and is detached before returning the new projection.
  (define (fresh f)
    (row 'time 0 'seq 0 'out '() 'orders '() 'lots '() 'runs '() 'offline '()
         'stock (opening-stock f) 'recipes (defaults f) 'last-used '() 'next 1 'serial 0 'scrap 0
         'reworked 0 'gates '() 'recalls '() 'links '()
         'jobs (if (factory-operational? f) (get (factory-operations f) 'jobs) '())
         'holds '() 'cancelled '() 'repairs '() 'counts '() 'measurements '() 'decisions '()
         'documents '() 'app_receipts '() 'app_observations '() 'workflows '() 'identities '() 'installed '() 'proofs '() 'incidents '() 'units '() 'cases '() 'allocations '() 'origins '() 'process-origins '() 'references '()
         'incoming '() 'admissions '() 'outside '() 'rework-inputs '() 'warehouse-receipts '() 'reconciliations '() 'material-changes '()
         'quality-issues '() 'capas '() 'spc-signals '() 'spc-observations '()
         'calibration-records '() 'preventive-orders '() 'asset-usage '() 'instruction-receipts '()
         'usage '() 'unbound-usage '() 'job-adjustments '() 'devices '() 'cycles '() 'activity empty-activity))
  (define (record-activity s . cmd)
    (let-values ([(activity event) (activity-transition (get s 'activity) (* 1000 (get s 'time)) cmd)])
      (apply emit (put s 'activity activity) event)))
  (define (emit s . e)
    (let ([s (put s 'seq (+ 1 (get s 'seq)) 'out (cons e (get s 'out)))])
      (case (car e)
        [(consumed split joined)
         (let ([link (if (memq (car e) '(split joined)) (cons (cadr e) (caddr e))
                         (cons (caddr e) (cadr e)))])
           (put s 'links (cons link (get s 'links))))]
        [(adjusted consumption-reversed installed)
         (put s 'material-changes
           (cons (row 'kind (symbol->string (car e))
                      'lot (case (car e) [(adjusted) (cadr e)] [(consumption-reversed) (caddr e)] [else (list-ref e 4)])
                      'qty (case (car e) [(adjusted) (caddr e)] [(consumption-reversed) (- (list-ref e 4))] [else 1])
                      'seq (get s 'seq)) (get s 'material-changes)))]
        [else s])))
  (define (find-row xs id)
    (or (find (lambda (r) (equal? id (get r 'id))) xs)
        (error 'factory "unknown id" id)))
  (define (order-of s id) (find-row (get s 'orders) id))
  (define (lot-of s id) (find-row (get s 'lots) id))
  (define (change s key entry)
    (let* ([xs (get s key)] [old (find-row xs (get entry 'id))])
      (put s key (map (lambda (x) (if (eq? x old) entry x)) xs))))
  (define (drop-lot s lot)
    (put s 'lots (remq (lot-of s (get lot 'id)) (get s 'lots))))
  (define (count-qty xs) (total (map (lambda (x) (get x 'qty)) xs)))
  (define (op-of f lot)
    (list-ref (recipe-ops (recipe-of f (get lot 'recipe))) (get lot 'index)))
  (define (trial? r)
    (exists (lambda (op) (equal? (operation-kind op) "first")) (recipe-ops r)))
  (define (gate-open? s lot)
    (or (get lot 'trial)
        (not (member (cons (get lot 'order) (get lot 'sku)) (get s 'gates)))))

  (define (new-lot s lot)
    (let* ([no (get s 'next)] [id (format "@B~a" no)]
           [next (put lot 'id id 'phase 'waiting 'ready (+ 1 (get s 'seq)) 'reason "")])
      (emit (put s 'lots (cons next (get s 'lots)) 'next (+ 1 no))
            'lot id (get next 'order) (get next 'sku) (get next 'qty) (get next 'recipe))))
  (define (child s lot amount)
    (let ([next (new-lot s (put lot 'qty amount))])
      (emit next 'split (get lot 'id) (get (car (get next 'lots)) 'id) amount)))
  ;; Partition all ordered observations with the same offsets as the WIP.
  (define (segment-lot lot offset n)
    (fold-left (lambda (p k)
                 (if (and (assq k p) (pair? (get p k)))
                     (put p k (list-head (list-tail (get p k) offset) n)) p)) lot '(pieces labels)))
  (define (divide s id n)
    (let ([lot (lot-of s id)])
      (require! (and (fixnum? n) (< 0 n (get lot 'qty)) (eq? 'waiting (get lot 'phase))
                     (not (member id (get s 'recalls))) (not (assq 'transport lot))
                     (not (assq 'fixed lot)) (not (get lot 'remaining)) (not (get lot 'picked)) (null? (lot-labels lot))
                     (null? (get lot 'pieces))) "cannot split this lot")
      (child (child (drop-lot s lot) lot n) lot (- (get lot 'qty) n))))

  ;; Split at the constrained operation, not at release. Upstream setup,
  ;; consumption and piece provenance must be charged exactly once.
  (define (split-for-capacity f s)
    (define (partition-lot s lot)
      (define op (op-of f lot))
      (define limit (operation-capacity op))
      (if (or (not (eq? 'waiting (get lot 'phase))) (<= (get lot 'qty) limit)
              (member (get lot 'id) (get s 'recalls))) s
          (begin
            (require! (and (equal? (operation-split-policy op) "auto")
                           (not (get lot 'remaining)) (not (pair? (get lot 'picked))))
                      "lot cannot be split at this operation" (get lot 'id))
            (let loop ([s (drop-lot s lot)] [left (get lot 'qty)])
              (if (zero? left) s
                  (let* ([n (min left limit)]
                         [segment (segment-lot lot (- (get lot 'qty) left) n)])
                    (loop (child s segment n) (- left n))))))))
    (fold-left partition-lot s (reverse (get s 'lots))))

  ;; Unissued requirements, including other customers' open jobs.
  (define (outstanding f s sku)
    (total (map (lambda (lot)
                  (let ([n (assoc sku (part-bom (product f (get lot 'sku))))])
                    (cond [(not n) 0]
                          [(assq 'charged lot)
                           (- (* (- (cdr n) (charged-per lot sku)) (get lot 'qty))
                              (if (pair? (get lot 'picked))
                                  (count-qty (filter (lambda (b) (equal? sku (get b 'sku))) (get lot 'picked))) 0))]
                          [(get lot 'picked) 0] [else (* (cdr n) (get lot 'qty))])))
                (get s 'lots))))
  (define (plan! f s order sku qty makeup?)
    (define owner (get order 'id))
    (define (matches? b)
      (define selected (and (assq 'pinned order) (assoc (get b 'sku) (get order 'pinned))))
      (or (not selected) (and (assq 'recipe b) (equal? (cdr selected) (get b 'recipe)))))
    (define (available id)
      (let ([n (free-stock (if (assq 'pinned order) (filter matches? (get s 'stock)) (get s 'stock)) id "")])
        (if (equal? "buy" (part-kind (product f id)))
            (max 0 (- n (outstanding f s id))) n)))
    (define (allowance id)
      (cond [(and (assq 'allowance order) (assoc id (get order 'allowance))) => cdr] [else 0]))
    (define (schedule s demand)
      (let* ([part (get demand 'part)] [p (product f part)] [n (get demand 'net)]
             [reserved (get demand 'allocated)]
             [s (if (not (assq 'allowance demand)) s
                    (let* ([o (order-of s owner)] [prior (cond [(assq 'allowance o) => cdr] [else '()])]
                           [rest (remp (lambda (x) (equal? (car x) part)) prior)]
                           [credit (get demand 'allowance)])
                      (emit (change s 'orders (put o 'allowance (cons (cons part credit) rest)))
                            'yield-planned owner part (get demand 'gross) (allowance part) n credit)))]
             [s (emit s 'demand owner part (get demand 'gross) reserved n)])
        (cond
          [(equal? "buy" (part-kind p)) (if (zero? n) s (emit s 'shortage owner part n))]
          [else
           (let* ([s (if (zero? reserved) s
                         (emit (put s 'stock (reserve-components (get s 'stock) part reserved owner matches?))
                               'reserved owner part reserved))]
                  [rev (cdr (assoc part (get order 'versions)))]
                  ;; A component taken entirely from stock on the first
                  ;; pass may be manufactured for the first time on makeup.
                  [trial (and (positive? n) (trial? (recipe-of f rev))
                              (not (member (cons owner part) (get s 'gates)))
                              (not (and makeup? (member part (get order 'approved-parts)))))]
                  [s (if trial (put s 'gates (cons (cons owner part) (get s 'gates))) s)]
                  [s (if (zero? n) s (emit s 'job owner part n rev))])
             (require! (<= n (* 10000 (part-lot p))) "job exceeds lot limit")
             (let loop ([s s] [sizes (batches n (part-lot p) trial)] [trial trial])
               (if (null? sizes) s
                   (let ([lot (row 'order owner 'sku part 'qty (car sizes) 'recipe rev
                                   'index 0 'trial trial 'group #f 'picked #f 'remaining #f 'retry '()
                                   'target #f 'pieces '())])
                     (let* ([ops (recipe-ops (recipe-of f rev))]
                            [lot (if (part-yield p) (put lot 'fixed #t) lot)]
                            [lot (if (operation-identity (car ops)) (put lot 'uid "") lot)]
                            [lot (if (exists (lambda (op) (pair? (operation-feeds op))) ops)
                                     (put lot 'charged '()) lot)])
                       (loop (new-lot s lot)
                             (cdr sizes) #f))))))])))
    (fold-left schedule s (explode f sku qty available allowance)))
  (define (book f s id sku qty priority due)
    (book-with-versions f s id sku qty priority due (get s 'recipes)))
  (define (bound-order f s id sku qty priority due versions)
    ;; Bind each selected recipe's timing at release. Split, rework and
    ;; makeup lots all resolve the same order. Keep checkpoint data plain.
    (define (timing choice)
      (cons (cdr choice)
            (map (lambda (op) (cons (operation-setup op) (operation-cycle op)))
                 (recipe-ops (recipe-of f (cdr choice))))))
    (require! (and (valid-id? id) (not (exists (lambda (o) (equal? (get o 'id) id)) (get s 'orders)))
                   (fixnum? priority) (<= 0 priority 100) (fixnum? due) (>= due 0))
              "invalid or duplicate order")
    (row 'id id 'sku sku 'qty qty 'priority priority 'due due 'good 0
                  'start (get s 'time) 'started #f 'closed #f 'short #f 'versions versions 'approved-parts '()
                  'version (factory-version f) 'release (and (assq 'release s) (get s 'release))
                  'timings (map timing versions)))
  ;; Product demand is acyclic. Visit all parents first so a shared
  ;; component has a single unambiguous, order-scoped revision.
  (define (component-versions f sku versions)
    (define visited '())
    (define order '())
    (define pinned '())
    (define (visit id)
      (unless (member id visited)
        (set! visited (cons id visited))
        (for-each (lambda (n) (visit (car n))) (part-bom (product f id)))
        (set! order (cons id order))))
    (define (bind line)
      (let* ([id (get line 'part)] [rev (get line 'sourceRecipe)] [prior (assoc id pinned)])
        (unless (equal? rev "-")
          (require! (or (not prior) (equal? rev (cdr prior))) "同一自制件绑定了不同工艺" id)
          (unless prior
            (set! pinned (cons (cons id rev) pinned))
            (set! versions (cons (car pinned) (remove (assoc id versions) versions)))))))
    (visit sku)
    (for-each (lambda (id)
                (let ([rev (assoc id versions)])
                  (when rev
                    (for-each (lambda (op) (for-each bind (operation-feeds op)))
                              (recipe-ops (recipe-of f (cdr rev))))))) order)
    (values versions pinned))
  (define (book-with-versions f s id sku qty priority due versions)
    (define-values (selected pinned) (component-versions f sku versions))
    (let* ([o (bound-order f s id sku qty priority due selected)]
           [o (if (null? pinned) o (put o 'pinned pinned))])
      (plan! f (emit (put s 'orders (append (get s 'orders) (list o)))
                     'ordered id sku qty priority due) o sku qty #f)))

  (define (imported-lot? s lot)
    (exists (lambda (o) (and (assq 'external o) (equal? lot (get o 'external)))) (get s 'orders)))
  ;; An opening balance is a single already issued transfer lot. Bind the
  ;; exact revision, but never fabricate upstream receipts or consumption.
  (define (adopt-wip f s id sku recipe version lot qty step source ref priority due)
    (define r (recipe-of f recipe))
    (define ops (recipe-ops r))
    (define suffix (memp (lambda (op) (equal? step (operation-name op))) ops))
    (define versions (cons (cons sku recipe) (remp (lambda (v) (equal? sku (car v))) (get s 'recipes))))
    (require! (and suffix (not (part-yield (product f sku))) (not (operation-identity (car ops))) (equal? sku (recipe-part r)) (eqv? version (factory-version f))
                   (valid-id? source) (equal? source (operation-entry-source (car suffix)))
                   (fixnum? qty) (<= 1 qty (part-lot (product f sku)))
                   (external-lot? lot) (available-uid? s lot))
              "invalid WIP identity, quantity, revision or entry" lot step)
    (let* ([order (put (bound-order f s id sku qty priority due versions)
                       'external lot 'entry step 'source source 'evidence ref)]
           [s (emit (put s 'orders (append (get s 'orders) (list order))) 'ordered id sku qty priority due)]
           [item (row 'id lot 'order id 'sku sku 'qty qty 'recipe recipe 'index (- (length ops) (length suffix))
                      'trial #f 'group #f 'picked 'consumed 'remaining #f 'retry '() 'target #f 'pieces '()
                      'phase 'waiting 'ready (+ 1 (get s 'seq)) 'reason "")]
           [s (emit (put s 'lots (cons item (get s 'lots))) 'lot lot id sku qty recipe)])
      (emit s 'wip-adopted lot id sku recipe version qty step source ref)))
  (define (choice-ready? op lot)
    (or (not (operation-choice-policy op))
        (and (assq 'decision lot) (equal? (get lot 'decision) (operation-name op)))))

  (define (movement s kind id kit)
    (fold-left (lambda (s b)
                 (emit s kind id (get b 'lot) (get b 'sku) (get b 'qty))) s kit))
  ;; A partial scan verifies the kit for one dispatch token only. The
  ;; evidence remains in the journal when that dispatch is withdrawn.
  (define (clear-kit-scans lot)
    (let ([kit (get lot 'picked)])
      (if (pair? kit)
          (put lot 'picked (map (lambda (b) (remp (lambda (p) (memq (car p) '(scan fits))) b)) kit))
          lot)))
  (define (stage-selection f s lot op employee ref revision fields)
    (define spec (operation-selection op))
    (define id (get lot 'id))
    (define (note next b)
      (define m (get b 'basis))
      (emit next 'selection-source id ref (get b 'sku) (get b 'lot) (get b 'qty) (get m 'uid)
            (get m 'feature) (get m 'revision) (get m 'reading) (get m 'release) (get m 'value) (get m 'coefficient)))
    (require! (and spec (eqv? revision (get spec 'revision)) (= (length fields) (* 2 (length (get spec 'terms))))
                   (eq? 'waiting (get lot 'phase)) (not (get lot 'picked)) (null? (get lot 'charged))
                   (not (member (get lot 'order) (get s 'holds))) (not (member id (get s 'recalls)))
                   (gate-open? s lot) (not (lot-issue-blocker s lot #t))) "选配版本、来源或待配状态不符" id)
    (let-values ([(sources refs) (let loop ([xs fields] [ids '()] [refs '()])
                                   (if (null? xs) (values (reverse ids) (reverse refs))
                                       (loop (cddr xs) (cons (car xs) ids) (cons (cadr xs) refs))))])
      (let-values ([(stock slices value) (select-slices f s lot op sources #f)])
        (require! (equal? refs (map (lambda (b) (get (get b 'basis) 'reading)) slices)) "选配量测引用已变化")
        (require! (<= (get spec 'lower) value (get spec 'upper)) "实测组合超出选配窗口" id)
        (let* ([kit (map (lambda (b) (put b 'selection ref)) slices)]
               [next (change (put s 'stock stock) 'lots (put lot 'picked kit))]
               [next (emit next 'kit-selected id ref (get lot 'order) (get lot 'recipe) (operation-name op)
                           (get spec 'id) revision employee value (get spec 'unit) (get spec 'lower) (get spec 'upper))])
          (movement (fold-left note next kit) 'issued id kit)))))
  (define (stage-kit f s id permit)
    (let ([lot (lot-of s id)])
      (require! (not (member (get lot 'order) (get s 'holds))) "job is on hold")
      (require! (and (not (get lot 'picked)) (eq? 'waiting (get lot 'phase))) "already issued")
      (require! (not (operation-selection (op-of f lot))) "该工序必须按实测选配备料")
      (require! (not (and permit (assq 'charged lot))) "工序实物核验不接受整套替代")
      (let-values ([(stock slices)
                    (apply (if permit substitute-kit pick-kit) f (get s 'stock) (operation-product f lot)
                           (get lot 'qty) (get lot 'order) (if permit (list-head permit 3) '()))])
        (let ([s (if permit
                     (emit s 'substitution-approved id (car permit) (cadr permit)
                           (get (car slices) 'sku) (get (car slices) 'qty) (caddr permit) (cadddr permit))
                     s)])
          (movement (change (put s 'stock stock) 'lots (put lot 'picked slices)) 'issued id slices)))))
  (define (stage f s id) (stage-kit f s id #f))
  (define (stage-substitute f s id required source actor reason)
    (stage-kit f s id (list required source actor reason)))
  (define (unstage s id)
    (let* ([lot (lot-of s id)] [kit (get lot 'picked)])
      (require! (and (pair? kit) (eq? 'waiting (get lot 'phase)))
                "return requires withdrawal of the unstarted dispatch")
      (movement (change (put s 'stock (restore-kit (get s 'stock) kit)) 'lots
                        (put lot 'picked #f)) 'returned id kit)))
  ;; A direct dispatch can issue before its token is allocated. Resolve that
  ;; reference in the same transition before committing the usage record.
  (define (bind-usage s token)
    (let ([pending (get s 'unbound-usage)])
      (if (null? pending) s
          (put s 'usage (append (map (lambda (u) (put u 'token token)) pending) (get s 'usage))
                 'unbound-usage '()))))
  ;; A manual receipt is for one source and must divide across this WIP,
  ;; never the whole order or a pooled quantity from different sources.
  (define (manual-remainder lot n) (mod n (get lot 'qty)))
  (define (consume f s id . request)
    (define lot (lot-of s id))
    (define op (op-of f lot))
    (define timing (if (null? request) "dispatch" (car request)))
    (define manual? (equal? timing "manual"))
    (define by-step (assq 'charged lot))
    (define r (find (lambda (r) (member id (get r 'members))) (get s 'runs)))
    (define witness (and r (find (lambda (x) (= (get r 'token) (get x 'token))) (get s 'cycles))))
    (define (selected? b)
      (and (equal? timing (feed-timing op (get b 'sku)))
           (or (not manual?) (equal? (get b 'lot) (cadr request)))))
    (define (record s b)
      (let* ([token (and r (get r 'token))] [key (if token 'usage 'unbound-usage)]
             [u (row 'seq (+ 1 (get s 'seq)) 'wip id 'token token 'uid (lot-uid lot)
                     'recipe (get lot 'recipe) 'step (operation-name op) 'timing timing
                     'job (get lot 'order) 'time_ms (get s 'time) 'part (get b 'sku)
                     'lot (get b 'lot) 'qty (get b 'qty) 'unit (part-unit (product f (get b 'sku)))
                     'delivery (and (assq 'delivery b) (get b 'delivery))
                     'reference (cond [manual? (cadddr request)] [(assq 'scan b) => cdr]
                                      [(and witness (member (get witness 'phase) '("start" "complete"))) (get witness 'ref)]
                                      [else #f]))]
             ;; reserve-piece has already advanced the FIFO cursor. The
             ;; coordinate is a source allocation, not another observed scan.
             [u (if (assq 'sites b)
                    (let ([end (cdr (assoc (get b 'lot) (get s 'allocations)))] [n (get b 'qty)])
                      (put u 'allocated_sites (list-head (list-tail (get b 'sites) (- end n)) n))) u)]
             [u (if (assq 'selection b) (put u 'selection (get b 'selection)) u)]
             [s (put s key (cons u (get s key)))])
        (apply emit s 'consumed id (get b 'lot) (get b 'sku) (get b 'qty)
               (if (assq 'uid lot) (list (lot-uid lot) (get lot 'recipe) (operation-name op) token) '()))))
    (let* ([s (if (get lot 'picked) s (stage f s id))] [picked (get (lot-of s id) 'picked)]
           [slices (if (pair? picked) picked '())] [due (filter selected? slices)]
           [rest (remp selected? slices)]
           [n (and manual? (caddr request))])
      (when manual?
        (require! (and (pair? due) (null? (cdr due)) (fixnum? n) (<= 1 n (get (car due) 'qty))
                       (zero? (manual-remainder lot n))) "手工实耗须匹配已领来源且可按件分配"))
      (when (equal? timing "begin")
        (check-selection! f s lot op)
        (require! (not (exists (lambda (b) (equal? "scan" (feed-timing op (get b 'sku)))) rest))
                  "scan all staged material before startup" id))
      (when (equal? timing "finish") (require! (null? rest) "存在尚未确认的工序用料" id))
      (cond [(or (eq? 'consumed picked) (and (pair? rest) (null? due))) s]
            [(null? due) (change s 'lots (put lot 'picked 'consumed))]
            [else
             (let* ([kit (if manual? (list (put (car due) 'qty n)) due)]
                    [rest (if (and manual? (< n (get (car due) 'qty)))
                              (cons (put (car due) 'qty (- (get (car due) 'qty) n)) rest) rest)]
                    [qty (get lot 'qty)]
                    [credits (and by-step
                      (fold-left (lambda (cs line)
                        (let* ([sku (get line 'part)]
                               [amount (count-qty (filter (lambda (b) (equal? sku (get b 'sku))) kit))])
                          (require! (zero? (mod amount qty)) "实耗不可按件分配" sku)
                          (if (zero? amount) cs (cons (list (get lot 'index) sku (div amount qty)) cs))))
                        (get lot 'charged) (operation-feeds op)))])
               (for-each (lambda (b)
                           (require! (or (not (operation-kit op)) (and (assq 'ticket b) (assq 'delivery b)))
                                     "未确认配送，不得实耗" (get b 'lot))
                           (require! (not (expired? b (get s 'time))) "已领批次超过有效期，请退料" (get b 'lot))
                           (require! (not (member (get b 'lot) (get s 'recalls))) "quarantined issue")) kit)
               (let* ([y (and (assq 'fixed lot) (zero? (get lot 'index)) (part-yield (product f (get lot 'sku))))]
                      [b (and y (find (lambda (b) (equal? (get y 'carrier) (get b 'sku))) kit))])
                 (when y
                   (require! (and b (= (get lot 'qty) (length (get y 'sites)) (get b 'qty))
                                  (not (assq 'carrier lot))) "整拼投料必须来自一个完整载体" id))
               (let-values ([(s pieces) (if (factory-controlled? f) (allocate-pieces f s lot kit) (values s '()))])
                 (let* ([lot (if y (put lot 'carrier (get b 'lot)) lot)]
                        [s (if y (emit s 'carrier-loaded id (get b 'lot) (get b 'qty)) s)]
                        [item (put lot 'picked (if (null? rest) 'consumed rest) 'pieces pieces)]
                        [item (cond [by-step (let ([p (put item 'charged credits)])
                                              (if (and (not (assq 'uid lot)) (zero? (get lot 'index))
                                                       (null? rest) (null? (get lot 'charged)))
                                                  (put p 'consumption (cons id kit)) p))]
                                    [(and (factory-controlled? f) (factory-operational? f)) (put item 'consumption (cons id kit))]
                                    [else item])]
                        [fits (apply append (map (lambda (b) (cond [(assq 'fits b) => cdr] [else '()])) kit))]
                        [s (put (change s 'lots item) 'installed
                             (append (map (lambda (p) (get p 'uid)) fits) (get s 'installed)))]
                        [s (fold-left record s kit)])
                   (if (assq 'uid lot) (apply emit s 'inputs-consumed id (lot-uid lot) (get lot 'recipe)
                                       (operation-name op) (get lot 'order) (map (lambda (x) (get x 'lot)) kit)) s)))))])))

  ;; Members retain distinct IDs through a shared furnace cycle.
  (define (heat-load f s lot eligible?)
    (define op (op-of f lot))
    (define (same? x)
      (and (equal? (get lot 'order) (get x 'order)) (equal? (get lot 'recipe) (get x 'recipe))))
    (if (get lot 'group)
        (map (lambda (id) (lot-of s id)) (get lot 'group))
        (let loop ([xs (reverse (get s 'lots))] [group (list lot)]
                   [space (- (operation-capacity op) (get lot 'qty))] [incoming? #f])
          (cond
            [(zero? space) (reverse group)]
            [(null? xs) (if (and incoming? (not (get lot 'trial))) '() (reverse group))]
            [else
             (let ([x (car xs)])
               (cond
                 [(or (eq? x lot) (not (same? x)) (> (get x 'qty) space)
                      (member (get x 'id) (get s 'recalls)) (not (gate-open? s x)))
                  (loop (cdr xs) group space incoming?)]
                 [(and (eq? 'waiting (get x 'phase)) (= (get x 'index) (get lot 'index))
                       (not (get x 'remaining)) (eligible? x))
                  (loop (cdr xs) (cons x group) (- space (get x 'qty)) incoming?)]
                 [else
                  (loop (cdr xs) group space
                        (or incoming? (< (get x 'index) (get lot 'index))))]))]))))

  ;; Only post-QA receipt increases fulfillment. A terminal scrap never does.
  (define (arrive f s lot)
    (if (and (fulfillment-policy f) (equal? "finish" (part-kind (product f (get lot 'sku)))))
        (begin
          (require! (and (assq 'warehouse_quality lot) (pair? (get lot 'warehouse_quality)))
                    "缺少本批制造后的合格检验处置，不能进入待入库" (get lot 'id))
          (emit (change s 'lots (put lot 'phase 'awaiting-stock 'reason "warehouse"))
                'output-awaiting-receipt (get lot 'id) (get lot 'order) (get lot 'qty)))
        (stock-output f s lot)))
  (define (stock-output f s lot)
    (when (assq 'charged lot)
      (require! (and (or (not (assq 'uid lot)) (not (equal? "" (get lot 'uid))))
                     (for-all (lambda (n) (= (cdr n) (charged-per lot (car n))))
                              (part-bom (product f (get lot 'sku)))))
                "在制身份或工序投料未完成"))
    (let* ([id (get lot 'id)] [n (get lot 'qty)] [sku (get lot 'sku)] [p (product f sku)]
           [owner (get lot 'order)] [order (order-of s owner)]
           [stock (add-stock (get s 'stock) id sku owner n)]
           [stock (if (assq 'charged lot)
                      (map (lambda (b) (if (equal? (get b 'lot) id)
                                           (let ([item (put b 'recipe (get lot 'recipe))])
                                             (if (assq 'fixed lot) (put item 'sites (lot-labels lot)) item)) b)) stock)
                      stock)]
           [s (if (assq 'fixed lot)
                  (begin
                    (require! (and (assq 'separated lot) (= n (length (lot-labels lot)))) "未完成整拼分离或板位缺失" id)
                    (apply emit s 'carrier-output id (get lot 'carrier) (get lot 'separated) (lot-labels lot))) s)]
           [s (if (factory-controlled? f) (register-origin s lot) s)]
           [s (emit (put (drop-lot s lot) 'stock stock) 'received id sku n (part-bin p) owner)]
           [s (if (equal? "finish" (part-kind p))
                  (put s 'app_receipts (cons (row 'seq (get s 'seq) 'time_ms (get s 'time) 'job owner
                        'lot id 'part sku 'qty n 'bin (part-bin p) 'unit (part-unit p)) (get s 'app_receipts))) s)]
           [s (if (equal? "finish" (part-kind p))
                  (let loop ([i n] [s s])
                    (if (zero? i) s
                        (let* ([sn (+ 1 (get s 'serial))] [number (unit-serial sn)]
                               [next (if (factory-controlled? f) (serial-record s number lot (- n i)) s)])
                          (loop (- i 1) (emit (put next 'serial sn) 'serialized number id owner)))))
                  s)])
      (if (not (equal? sku (get order 'sku))) s
          (let* ([good (+ n (get order 'good))] [done (and (= good (get order 'qty)) (not (fulfillment-policy f)))]
                 [s (change s 'orders (put order 'good good 'closed (and done (get s 'time))))])
            (require! (<= good (get order 'qty)) "excess receipts")
            (if done (emit s 'fulfilled owner good (max 0 (- (get s 'time) (get order 'due)))) s))))))
