(library (mes factory mom states)
  (export attempt-transition attempt-phase machine-state restore-allowed? gauge-current? repair-plan)
  (import (chezscheme) (mes factory model))

  ;; An attempt (procedure), a machine and a job have different lifetimes.
  ;; These are MES observations, never PLC control or safety commands.
  (define transitions
    '((ack "accepted" "dispatched")
      (begin-work "running" "accepted")
      (continue-work "running" "paused")
      (suspend "paused" "running")
      (lost "unknown" "dispatched" "accepted" "running" "paused" "inspecting")
      (verify-running "running" "unknown")
      (verify-completed "running" "unknown")
      (verify-failed "pending" "unknown")
      (approve-recovery "retired" "pending")
      (finish-work "inspecting" "running")
      (report "retired" "running")
      (reading "inspecting" "inspecting")
      (quality "retired" "inspecting")))
  (define (attempt-transition run command)
    (let ([edge (assq command transitions)])
      (require! (and edge (member (get run 'state) (cddr edge)))
                "当前状态不接受该回执" command (get run 'state))
      ;; 'retired' means the old token disappears in this transaction.
      ;; Finishing with a standard keeps the token until inspection ends.
      (case command
        [(finish-work) (if (get (get run 'control) 'standard) "inspecting" "retired")]
        [(verify-completed) (if (equal? (get run 'previous) "inspecting") "inspecting" "running")]
        [(verify-running)
         (require! (not (equal? (get run 'previous) "inspecting")) "待检工序已完工，禁止重新开工")
         (cadr edge)]
        [(report)
         (require! (not (get (get run 'control) 'standard)) "必须实测并作出质量处置" (get run 'token))
         (cadr edge)]
        [else (cadr edge)])))

  ;; The command state authorizes the adapter. Only a matching first frame
  ;; starts the physical clock. Keep both concepts in the same projection.
  (define (attempt-phase run)
    (if (and (equal? (get run 'state) "running") (get run 'awaiting_start))
        "permitted" (get run 'state)))

  ;; PackML subset. Dispatched is not an observed start, and a lost ACK
  ;; cannot be interpreted as a stop. Hold retains the whole crew and kit.
  (define (machine-state run offline?)
    (let ([phase (and run (attempt-phase run))])
      (cond [(equal? phase "unknown") "Unknown"]
            [(or offline? (equal? phase "pending")) "Stopped"]
            [(not run) "Idle"]
            [(equal? phase "dispatched") "Idle"]
            [(member phase '("accepted" "permitted")) "Starting"]
            [(equal? phase "running") "Execute"]
            [(equal? phase "paused") (if (equal? (get run 'cause) "external") "Suspended" "Held")]
            [(equal? phase "inspecting") "Complete"]
            [else "Unknown"])))
  (define (repair-plan f id)
    (and (factory-operational? f)
         (ops-find (factory-operations f) 'services 'machine id)))
  (define (restore-allowed? f s id)
    (and (assoc id (get s 'offline)) (not (repair-plan f id))))
  (define (gauge-current? f id t)
    (let ([cal (and (factory-controlled? f)
                    (ops-find (factory-execution f) 'calibrations 'gauge id))])
      (or (not cal) (< t (get cal 'until))))))
