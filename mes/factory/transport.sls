(library (mes factory transport)
  (export from-machine pending-lane depart confirm-arrival unload make-virtual-carrier stale-arrival? vehicle-outage)
  (import (chezscheme) (mes calendar) (mes factory model) (mes factory flow))

  ;; Mark only successful output. A split before departure creates separate
  ;; transfer lots. A retry, pause or start must not repeat a completed move.
  (define (from-machine f lot machine)
    (if (exists (lambda (l) (and (get l 'enabled) (equal? (get l 'from) machine))) (factory-lanes f))
        (put lot 'origin-machine machine) lot))
  (define (pending-lane f lot op)
    (and (assq 'origin-machine lot)
         (find (lambda (l)
                 (and (get l 'enabled) (equal? (get l 'from) (get lot 'origin-machine))
                      (equal? (get l 'pool) (operation-machine-pool op))
                      (asset-eligible? op (asset-of f (get l 'to)))))
               (factory-lanes f))))
  (define (unload lot)
    (remp (lambda (p) (memq (car p) '(origin-machine transport))) lot))

  ;; Reserve a destination slot at departure. It remains occupied until
  ;; the downstream dispatch. Capacity counts transfer lots, not pieces.
  (define (depart s lot lane vehicle wait)
    (define id (get lane 'id))
    (define reserved
      (filter (lambda (x) (and (assq 'transport x) (equal? (get (get x 'transport) 'lane) id)))
              (get s 'lots)))
    (cond
      [(exists (lambda (x) (eq? (get x 'phase) 'transit)) reserved) (wait "carrier" id)]
      [(>= (length reserved) (get lane 'slots)) (wait "buffer" id)]
      [else
       (let* ([now (get s 'time)] [token (+ 1 (get s 'seq))] [due (+ now (get lane 'ms))]
              [move (row 'vehicle vehicle 'lane id 'token token 'start now 'due due 'from (get lane 'from) 'to (get lane 'to))]
              [next (put (unload lot) 'transport move 'phase 'transit 'reason "transit" 'detail id)])
         (let ([s (emit (change s 'lots next) 'departed (get lot 'id) token id
                        (get lane 'from) (get lane 'to) (get lane 'distance) due)])
           (if vehicle
               (record-activity s 'transfer-loaded token vehicle (get lot 'id) (get lane 'from)
                                (get lane 'to) (get lot 'id)) s)))]))
  (define (confirm-arrival s id token . proof)
    (define lot (lot-of s id))
    (require! (and (eq? 'transit (get lot 'phase)) (eqv? token (get (get lot 'transport) 'token)))
              "搬运令牌已失效" id)
    (let ([move (get lot 'transport)])
      (require! (>= (get s 'time) (get move 'due)) "早于最短搬运时间" id)
      (let* ([vehicle (get move 'vehicle)] [to (get move 'to)]
             [s (if vehicle
                    (begin
                      (require! (and (equal? proof (list vehicle to)) (not (assoc vehicle (get s 'offline))))
                                "搬运设备或到站证据不匹配" id)
                      (record-activity s 'transfer-unloaded token vehicle id to id))
                    (begin (require! (null? proof) "unexpected arrival proof") s))])
        (emit (change s 'lots (put lot 'phase 'waiting 'target to 'reason ""
                                   'ready (+ 1 (get s 'seq))))
              'arrived id token (get move 'lane) to))))

  ;; Keep both the cargo and its reserved slot during an outage. Only
  ;; elapsed service time counts toward the minimum travel duration.
  (define (vehicle-outage s vehicle stop?)
    (define now (get s 'time))
    (define (matches? x)
      (and (eq? (get x 'phase) 'transit) (equal? vehicle (get (get x 'transport) 'vehicle))))
    (let ([lot (find matches? (get s 'lots))])
      (if (not lot) s
          (let* ([m (get lot 'transport)] [id (get m 'token)]
                 [remaining (if stop? (max 0 (- (get m 'due) now)) (get m 'paused))]
                 [move (if stop? (put m 'paused remaining) (put m 'paused #f 'due (+ now remaining)))])
            (emit (change s 'lots (put lot 'transport move))
                  (if stop? 'transfer-paused 'transfer-resumed) id vehicle remaining)))))
  ;; Only a DES driver has a virtual carrier. Never infer arrival in the
  ;; reducer from elapsed time. A live tick cannot acknowledge delivery.
  (define (stale-arrival? s cmd now)
    (let ([lot (find (lambda (x) (equal? (get x 'id) (cadr cmd))) (get s 'lots))])
      (or (not lot) (not (eq? 'transit (get lot 'phase)))
          (not (eqv? (caddr cmd) (get (get lot 'transport) 'token)))
          (< now (get (get lot 'transport) 'due))
          (and (get (get lot 'transport) 'vehicle)
               (assoc (get (get lot 'transport) 'vehicle) (get s 'offline))))))
  (define (make-virtual-carrier q)
    (define sent (make-eqv-hashtable))
    (lambda (s)
      (for-each
        (lambda (lot)
          (when (eq? (get lot 'phase) 'transit)
            (let* ([m (get lot 'transport)] [token (get m 'token)])
              (if (and (get m 'vehicle) (assoc (get m 'vehicle) (get s 'offline)))
                  (hashtable-delete! sent token)
                  (unless (hashtable-contains? sent token)
                    (let ([at (max (get s 'time) (get m 'due))])
                      (hashtable-set! sent token at)
                      (schedule! q at (format "@arrival-~a-~a" token at)
                        (append (list 'confirm-arrival (get lot 'id) token)
                                (if (get m 'vehicle) (list (get m 'vehicle) (get m 'to)) '()))))))))) (get s 'lots)))))
