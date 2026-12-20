(library (mes factory operations)
  (export operations-command supply-command immediate-order control-specs checked-disposition location-of active-repairs
          count-discrepancies operations-settled? pause-repairs
          capture-job-adjustments job-delivery job-adjustments settleable?)
  (import (chezscheme) (mes factory model) (only (mes factory resources) pending-releases)
          (mes factory mom production) (mes factory mom quality)
          (mes factory mom warehouse) (mes factory mom maintenance) (mes factory mom fulfillment) (mes factory mom assurance))

  ;; The four operation libraries share one state transition and journal.
  (define (operations-settled? s . pin)
    ;; Never erase active owners before distinguishing them from late releases.
    (and (or (and (pair? pin) (car pin)) (and (null? (get s 'lots)) (null? (get s 'runs))))
         (null? (pending-releases s))
         (assurance-settled? s)
         (null? (get s 'offline)) (null? (get s 'recalls))
         (for-all (lambda (d) (get d 'closed)) (get s 'documents))
         (for-all (lambda (r) (not (equal? (get r 'state) "pending"))) (get s 'incoming))
         (for-all (lambda (r) (member (get r 'state) '("consumed" "returned" "waived"))) (get s 'rework-inputs))
         (for-all (lambda (c) (get c 'closed)) (get s 'cases))
         (null? (get s 'holds)) (null? (active-repairs s)) (null? (count-discrepancies s))))

  (define (operations-command f s cmd)
    (define (invoke fn arity)
      (require! (= arity (length (cdr cmd))) "invalid operations command arity" (car cmd))
      (apply fn f s (cdr cmd)))
    (require! (factory-operational? f) "this command requires an operations model" (car cmd))
    (case (car cmd)
      [(open-quality investigate-quality review-quality execute-quality reopen-quality verify-quality open-capa amend-capa plan-capa-task review-capa
        complete-capa-task verify-capa open-calibration record-calibration review-calibration ack-instruction)
       (assurance-command f s cmd)]
      [(receive-material inspect-material release-material return-material authorize-job authorize-rework
        deliver-rework consume-rework return-rework receive-output reconcile-job) (fulfillment-command f s cmd)]
      [(schedule-job) (invoke schedule-job 9)]
      [(release-job) (invoke release-job 1)] [(cancel-job) (invoke cancel-job 2)]
      [(reprioritize-job) (invoke reprioritize-job 3)] [(resize-job) (invoke resize-job 3)]
      [(short-close-job) (invoke short-close-job 2)] [(makeup-job) (invoke makeup-job 4)]
      [(settle-kit) (invoke settle-kit 4)]
      [(withdraw-dispatch) (invoke withdraw-dispatch 3)] [(scan-material) (invoke scan-material 6)]
      [(hold-job) (invoke hold-job 2)] [(resume-job) (invoke resume-job 1)]
      [(measure) (invoke measure 5)]
      [(move-stock) (invoke move-stock 5)] [(count-stock) (invoke count-stock 5)]
      [(reconcile) (invoke reconcile 3)]
      [(open-repair) (invoke open-repair 4)] [(start-repair) (invoke start-repair 2)]
      [(finish-repair) (invoke finish-repair 3)] [(verify-repair) (invoke verify-repair 4)]
      [else (error 'factory "unknown command" (car cmd))])))
