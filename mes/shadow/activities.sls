(library (mes shadow activities)
  (export observe-activity!)
  (import (chezscheme) (swish json) (mes shadow model) (mes shadow projection)
          (mes factory model) (mes factory activity) (mes factory domain) (only (mes metamodel) valid-id?))

  ;; Translate only evidence present in each stream. The physical ledger
  ;; spans all products, batches and local route projections in this run.
  (define (observe-activity! source f version o ledger at save! count! emit!)
    (define us (get o 'us))
    (define ms (div us 1000))
    (define type (get o 'type))
    (define fact (get o 'fact))
    (define p (get o 'payload))
    (define ref-id (get o 'id))
    (define (v k)
      (let ([s (ref p k)]) (require! (valid-id? s) "invalid identifier" k) s))
    (define (track kind id) (at 'tracks (cons kind id)))
    (define (save kind id value) (save! 'tracks (cons kind id) value))
    (define (act . cmd)
      (let-values ([(next event) (activity-transition ledger us cmd)])
        (set! ledger next)
        (apply emit! event)))
    (define (claim asset owner) (act 'resource-claimed asset owner))
    (define (free asset owner) (act 'resource-released asset owner))
    (define (open id lot recipe step asset owner n)
      (act 'visit-opened id lot recipe step asset owner n))
    (define (close id lot step asset owner)
      (act 'visit-closed id lot step asset owner "done"))
    (define (job) (at 'lots (v 'lot_id)))
    ;; Pass the original evidence into the same factory commands used
    ;; in Live. A group owns one token, even after a member has finished.
    (define (apply-evidence owner lot command)
      (let* ([group (at 'cohorts owner)] [j (and lot (at 'lots lot))]
             [local (if group (get group 'run) (and j (get j 'native)))])
        (when local
          (let-values ([(next events) (factory-prepare f local ms (command (car (get local 'runs))))])
            (if group
                (save! 'cohorts owner (put group 'run next))
                (save! 'lots lot (put j 'native next)))))))
    (define (process)
      (let* ([lot (v 'lot_id)] [step (v 'source_step_id)] [asset (v 'tool_id)]
             [owner (v 'execution_id)] [id (v 'id)] [group (at 'cohorts owner)]
             [entry (track 'entry lot)] [j (job)])
        (require! j "missing admission" lot)
        (case fact
          [(start)
           (when (or entry (hashtable-contains? p 'entered_at_us))
             (require! (and entry (equal? (car entry) id) (equal? (cadr entry) step)
                            (= (caddr entry) (ref p 'entered_at_us))) "visit does not match entry" id)
             (emit! 'queue-elapsed id (- us (caddr entry)))
             (save 'entry lot #f) (count! 'entered-start))
           (when (or (not group) (null? (get group 'starts)))
             (claim asset owner)
             (when (equal? source "pyscfab") (save 'executor owner lot)))
           (open id lot (get j 'sku) step asset owner
                 (if (member step (get j 'unit-steps))
                     (get j 'qty) 0))]
          [(finish)
           (when (track 'executor owner)
             (require! (>= version 5) "missing independent release" owner)
             (save 'executor owner #f)
             (save 'retired owner #t))
           (close id lot step asset owner)
           ;; A batch has one process interval, even with many members.
           (when (and (equal? source "synthetic")
                      (or (not group) (= (+ 1 (length (get group 'ends))) (length (get group 'ids)))))
             (free asset owner))])))
    (define (unit)
      (let* ([j (job)] [visit (and j (get j 'active))] [unit (v 'id)]
             [owner (v 'execution_id)] [index (ref p 'index)]
             [stage (cond [(equal? type "cascade_unit_started") "begin"]
                          [(equal? type "cascade_slot2_started") "next"] [else "end"])]
             [key (list owner index)] [prev (track 'unit key)])
        (require! (and (pair? visit) (equal? owner (list-ref visit 3))
                       (fixnum? index) (<= 0 index) (< index (get j 'qty))
                       (equal? prev (cond [(equal? stage "begin") #f]
                                          [(equal? stage "next") (cons unit "begin")]
                                          [else (cons unit "next")])))
                  "invalid unit, stage or parent" unit)
        (act 'visit-unit (car visit) unit stage)
        (apply-evidence owner (v 'lot_id)
          (lambda (run) (list 'record-unit (get run 'token) (v 'lot_id) unit stage ref-id)))
        (save 'unit key (and (not (equal? stage "end")) (cons unit stage)))))
    (define (transfer)
      (let* ([pick? (equal? type "transfer_picked_up")]
             [id (v (if (or pick? (eq? fact 'deliver)) 'id 'transfer_id))]
             [lot (v 'lot_id)] [vehicle (v 'vehicle_id)] [carrier (v 'carrier_id)]
             [identity (list vehicle carrier lot)] [prior (track 'pickup id)])
        (if pick?
            (begin
              (require! (not prior) "duplicate pickup" id)
              (save 'pickup id (list identity (v 'origin_id) (v 'destination_id) (json:ref p 'visit_id #f))))
            (begin
              (require! (and prior (equal? identity (car prior))) "missing or mismatched pickup" id)
              (case fact
                [(load)
                 (require! (equal? (v 'port_id) (cadr prior)) "wrong loading port" id)
                 (act 'transfer-loaded id vehicle carrier (cadr prior) (caddr prior) lot)]
                [(deliver)
                 (require! (and (activity-ref ledger 'moves id) (not (track 'delivered id))
                                (equal? (cdr prior) (list (v 'origin_id) (v 'destination_id)
                                                         (json:ref p 'visit_id #f)))) "wrong delivery" id)
                 (save 'delivered id #t)]
                [(unload)
                 (require! (track 'delivered id) "unconfirmed delivery" id)
                 (act 'transfer-unloaded id vehicle carrier (v 'port_id) lot)
                 (save 'delivered id #f) (save 'pickup id #f)])))))
    (define (fab)
      (cond
        [(memq fact '(start finish)) (process)]
        [(equal? type "visit_entered")
         (let ([lot (v 'lot_id)] [id (v 'id)])
           (require! (and (job) (not (track 'entry lot)) (= us (ref p 'entered_at_us)))
                     "invalid visit entry" id)
           (save 'entry lot (list id (v 'source_step_id) us))
           (emit! 'visit-queued id lot (v 'source_step_id) us))]
        [(equal? type "machine_released")
         (let ([owner (v 'execution_id)])
           (free (v 'tool_id) owner)
           (if (track 'retired owner)
               (begin (save 'retired owner #f) (count! 'released-after-finish))
               (begin
                 (apply-evidence owner (track 'executor owner)
                   (lambda (run) (list 'release-resource (get run 'token) (get run 'machine) ref-id)))
                 (save 'executor owner #f)
                 (count! 'released-before-finish))))]
        [(member type '("cascade_unit_started" "cascade_slot2_started" "cascade_unit_completed")) (unit)]
        [(or (memq fact '(load deliver unload)) (equal? type "transfer_picked_up")) (transfer)]))

    ;; Each observed machining visit keeps its serial, asset and recipe.
    (define (station-start asset lot recipe)
      (let* ([r (car (recipes f))] [step (operation-name (car (recipe-ops r)))]
             [local (admit-projection f ms r ref-id 1 step "observation" ref-id 0)]
             [started (start-projection f (list local) ms)])
        (require! started "station start rejected" lot)
        (claim asset ref-id)
        (open ref-id lot recipe step asset ref-id 0)
        (save 'station asset (list ref-id lot recipe step started))))
    (define (station-end asset lot recipe)
      (let* ([x (track 'station asset)] [id (and x (car x))])
        (require! (and x (equal? lot (cadr x)) (equal? recipe (caddr x))) "station visit mismatch" asset lot)
        (let ([completed (finish-projection f (list-ref x 4) ms #f)])
          (require! (null? (get completed 'lots)) "station report rejected" lot))
        (close id lot (cadddr x) asset id)
        (free asset id)
        (emit! 'probe-completed lot (cadddr x) id "")
        (save 'station asset #f)
        (count! 'native)))
    (define (machining)
      (let* ([d (ref p 'data)] [station (v 'station)] [sn (v 'sn)])
        (cond
          [(member type '("transport_loaded" "transport_unloaded"))
           (let* ([members (ref d 'members)] [id (ref d 'move)] [vehicle (ref d 'vehicle)]
                  [dest (ref d 'destination)] [origin (ref d 'origin)])
             (require! (and (list? members) (pair? members) (for-all valid-id? members)
                            (for-all valid-id? (list id vehicle dest origin))) "invalid vehicle manifest")
             (if (equal? type "transport_loaded")
                 (begin
                   (apply act 'transfer-loaded id vehicle id origin dest members)
                   (for-each (lambda (x) (save 'cargo x id)) members))
                 (begin
                   (require! (and (if (equal? dest "asrs")
                                      (equal? members (json:ref d 'received #f))
                                      (for-all (lambda (x) (equal? id (track 'receipt x))) members))
                                  (activity-ref ledger 'moves id)
                                  (equal? origin (get (activity-ref ledger 'moves id) 'from)))
                             "missing or mismatched material receipt" id)
                   (apply act 'transfer-unloaded id vehicle id dest members)
                   (for-each (lambda (x)
                               (save 'cargo x #f) (save 'receipt x #f) (save 'at x dest)) members))))]
          [(member type '("delivered" "to_raw_store"))
           (let* ([id (track 'cargo sn)] [m (and id (activity-ref ledger 'moves id))])
             (require! (and m (not (track 'receipt sn))
                            (if (equal? type "delivered")
                                (and (equal? (get m 'vehicle) (ref d 'agv)) (equal? (get m 'to) (ref d 'to)))
                                (equal? "store" (get m 'to)))) "invalid material receipt" sn)
             (save 'receipt sn id))]
          [(equal? type "machining_start")
           (require! (equal? (track 'at sn) "cnc_in") "no confirmed inbound material" sn)
           (station-start station sn "machining")
           (save 'at sn #f) (count! 'inbound-start)]
          [(equal? type "machined") (station-end station sn "machining")])))
    (if (equal? source "machining") (machining) (fab))
    ledger))
