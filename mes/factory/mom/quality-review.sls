;; Generic nonconformance coordinates native IQC, production, repair and
;; finished-unit actions. An approval never fabricates their physical result.
(library (mes factory mom quality-review)
  (export quality-review-command open-quality-issue quality-refresh quality-resolved? issue-scope)
  (import (chezscheme) (mes factory model) (mes factory flow) (mes factory resources)
          (mes factory routing) (mes factory assurance-state) (mes factory mom assurance-common)
          (only (mes factory mom fulfillment) incoming-plan))
  (define (issue-scope f s kind target)
    (case (string->symbol kind)
      [(incoming) (find-row (get s 'incoming) target) (row 'jobs '() 'lots (list target) 'serials '() 'assets '())]
      [(job) (find-row (get s 'jobs) target) (row 'jobs (list target) 'lots '() 'serials '() 'assets '())]
      [(lot) (lot-of s target) (row 'jobs '() 'lots (list target) 'serials '() 'assets '())]
      [(unit) (let ([u (find-row (get s 'units) target)])
                (row 'jobs '() 'lots (list (get u 'lot)) 'serials (list target) 'assets '()))]
      [(asset) (require! (equal? "machine" (asset-kind (asset-of f target))) "质量设备对象须为物理资产")
               (row 'jobs '() 'lots '() 'serials '() 'assets (list target))]
      [else (error 'factory "未知质量问题范围" kind)]))
  (define (open-quality-issue f s id kind target reason employee ref system?)
    (unless system? (assurance-actor f s employee 'quality))
    (meaningful! reason)
    (let ([r (append (new-record s 'quality-issues id "investigation" employee ref)
                     (issue-scope f s kind target))])
      (save-new s 'quality-issues (put r 'scope kind 'target target 'reason reason
                                      'root_cause "" 'disposition "" 'investigator "" 'reviewer ""
                                      'approved_ms #f 'approved_seq #f 'executions '() 'evidence "")
                employee ref 'quality-issue-opened reason)))
  (define (quality-refresh f s)
    ;; Independent reason columns avoid clearing a recall or inventory hold.
    (put s 'stock
      (map (lambda (b)
             (put b 'assurance-held
               (and (or (issue-blocker s 'source (get b 'lot) #f)
                        (and (not (equal? "" (get b 'owner))) (job-issue-blocker s (get b 'owner) #f))) #t)))
           (get s 'stock))))
  (define (investigate f s id prior cause disposition employee ref)
    (define q (record-of s 'quality-issues id prior '("investigation")))
    (assurance-actor f s employee 'quality) (meaningful! cause)
    (require! (member disposition
                (case (string->symbol (get q 'scope))
                  [(incoming) '("release" "return")]
                  [(asset) '("repair")]
                  [(unit) '("release" "rework" "scrap")]
                  [else '("release" "rework")])) "处置方式不适用于此对象")
    (when (equal? disposition "return")
      (let ([r (find-row (get s 'incoming) (get q 'target))])
        (require! (= (- (get r 'qty) (get r 'returned))
                     (count-qty (filter (lambda (b) (equal? (get b 'lot) (get q 'target))) (get s 'stock))))
                  "整批退供前须退清在制备料；已消耗来料须审理实际受影响产品")))
    (revise-record s 'quality-issues (put q 'phase "review" 'root_cause cause 'disposition disposition
                                           'investigator employee) employee ref 'quality-investigated cause))
  (define (review f s id prior decision employee ref reason)
    (define q (record-of s 'quality-issues id prior '("review")))
    (assurance-actor f s employee 'reviewer) (meaningful! reason)
    (require! (and (member decision '("approve" "reject"))
                   (not (member employee (list (get q 'author) (get q 'investigator))))) "质量处置须独立审批")
    (revise-record s 'quality-issues
      (put q 'phase (if (equal? decision "approve") "implementation" "investigation")
             'reviewer employee 'approved_ms (get s 'time) 'approved_seq (+ 1 (get s 'seq)))
      employee ref 'quality-disposition-reviewed reason))
  (define (quality-resolved? s q ref employee)
    (define target (get q 'target))
    (define since (get q 'approved_seq))
    (define disposition (get q 'disposition))
    (define (late? r key)
      (let ([key (case key [(time_ms) 'seq] [(released_ms) 'released_seq] [(returned_ms) 'returned_seq]
                       [(reviewed) 'reviewed_seq] [(approved_ms) 'approved_seq] [else key])])
        (and (assq key r) (get r key) (> (get r key) since))))
    (define (case-result?)
      (exists (lambda (c) (and (get c 'closed) (> (get c 'closed_seq) since) (equal? ref (get c 'release))
                               (or (equal? target (get c 'source)) (member target (get c 'serials))
                                   (exists (lambda (u) (member (get u 'id) (get c 'serials)))
                                           (issue-members s q 'units))))) (get s 'cases)))
    (define (reworked? lot accepted)
      (or (not (equal? disposition "rework"))
          (exists (lambda (r) (and (> (get r 'seq) since) (< (get r 'seq) accepted)
                                  (member lot (issue-descendants s (row 'lots (list (get r 'lot)))))
                                  (equal? (get r 'action) "rework")))
                  (append (get s 'decisions) (get q 'executions)))))
    (define (accepted lot)
      (find (lambda (d) (and (late? d 'time_ms) (equal? (get d 'action) "accept")
                             (member lot (issue-descendants s (row 'lots (list (get d 'lot)))))
                             (reworked? lot (get d 'seq)))) (get s 'decisions)))
    (define (unit-resolved? u)
      (and (not (get u 'needs_check))
           (if (equal? disposition "scrap") (get u 'scrapped) (not (get u 'scrapped)))
           (exists (lambda (c) (and (get c 'closed) (> (get c 'closed_seq) since)
                                    (member (get u 'id) (get c 'serials))
                                    (or (not (equal? disposition "rework"))
                                        (exists (lambda (h) (and (assq 'seq h) (> (get h 'seq) since))) (get u 'history))
                                        (and (assq 'case_log c)
                                             (exists (lambda (h) (and (> (get h 'seq) since) (equal? (get h 'stage) "rework")
                                                                      (equal? (get h 'serial) (get u 'id)))) (get c 'case_log))))))
                   (get s 'cases))))
    (define (production-resolved?)
      (and (for-all (lambda (l) (and (eq? (get l 'phase) 'awaiting-stock) (accepted (get l 'id))))
                    (issue-members s q 'lots))
           (for-all unit-resolved? (issue-members s q 'units))))
    (define (production-proof?)
      (or (exists (lambda (l) (let ([d (accepted (get l 'id))]) (and d (native-reference d ref))))
                  (issue-members s q 'lots)) (case-result?)))
    (case (string->symbol (get q 'scope))
      [(incoming)
       (let ([r (find-row (get s 'incoming) target)])
         (if (equal? disposition "return")
             (and (equal? ref (get r 'prior)) (late? r 'returned_ms) (= (get r 'returned) (get r 'qty)))
             (and (production-resolved?)
                  (or (and (equal? ref (get r 'prior)) (equal? (get r 'state) "released") (late? r 'released_ms))
                      (and (equal? (get r 'state) "released")
                           (= 0 (count-qty (filter (lambda (b) (equal? (get b 'lot) target)) (get s 'stock))))
                           (pair? (append (issue-members s q 'lots) (issue-members s q 'units)))
                           (production-proof?))))))]
      [(asset)
       (or (exists (lambda (r) (and (equal? target (get r 'machine)) (eq? (get r 'phase) 'closed)
                                    (late? r 'reviewed) (equal? ref (get r 'review))
                                    (not (member employee (get r 'technicians))))) (get s 'repairs))
           (exists (lambda (r) (and (equal? target (get r 'gauge)) (equal? (get r 'phase) "approved")
                                    (> (get r 'approved_seq) (get q 'opened_seq)) (equal? ref (get r 'prior))
                                    (not (equal? employee (get r 'author))))) (get s 'calibration-records)))]
      [(unit)
       (and (unit-resolved? (find-row (get s 'units) target)) (case-result?))]
      [else
       (and (production-resolved?) (production-proof?))]))
  ;; A late hold can arrive after final inspection but before receipt. Reopen
  ;; that same native route under the approved disposition, retaining all
  ;; previous readings, identities and consumption. Never fabricate a pass.
  (define (execute-lot f s id prior lot-id employee ref)
    (define q (record-of s 'quality-issues id prior '("implementation")))
    (define lot (lot-of s lot-id))
    (define ops (recipe-ops (recipe-of f (get lot 'recipe))))
    (define quality-op (find (lambda (op) (member (operation-kind op) '("inspect" "test"))) (reverse ops)))
    (assurance-actor f s employee 'quality)
    (require! (and (eq? (get lot 'phase) 'awaiting-stock) quality-op
                   (member lot (issue-members s q 'lots))
                   (member (get q 'disposition) '("release" "rework"))) "该对象不在批准的待入库复检或返工范围")
    (let* ([rework? (equal? (get q 'disposition) "rework")]
           [index (- (length ops) (length (memq quality-op ops)))]
           [pending (put (remp (lambda (p) (eq? (car p) 'warehouse_quality)) lot)
                         'index index 'phase 'waiting 'remaining #f 'ready (get s 'seq) 'reason "" 'picked 'consumed)]
           [next (if rework? (retry-route f s pending) (change s 'lots pending))]
           [execution (row 'lot lot-id 'action (if rework? "rework" "reinspect") 'seq (+ 1 (get next 'seq)) 'reference ref)])
      (revise-record next 'quality-issues (put q 'executions (cons execution (get q 'executions)))
                     employee ref 'quality-disposition-started lot-id)))
  (define (execute f s id prior target employee ref)
    (define q (record-of s 'quality-issues id prior '("implementation")))
    (assurance-actor f s employee 'quality)
    (if (not (and (equal? (get q 'scope) "incoming") (equal? target (get q 'target))))
        (execute-lot f s id prior target employee ref)
        (let* ([r (find-row (get s 'incoming) target)]
               [available (count-qty (filter (lambda (b) (equal? target (get b 'lot))) (get s 'stock)))])
          (require! (and (member (get r 'state) '("released" "rejected")) (positive? available)
                         (member (get q 'disposition) '("release" "return"))) "来料当前没有可重新检验的实物或处置不适用")
          (let* ([plan (incoming-plan f (get r 'part))]
                 [entry (row 'lot target 'action "reinspect-incoming" 'seq (+ 1 (get s 'seq))
                             'reference ref 'incoming_snapshot r)]
                 [pending (put (remp (lambda (p) (memq (car p) '(approval approver reason released_ms released_seq))) r)
                               'revision (get plan 'revision) 'samples (get plan 'samples)
                               'state "pending" 'readings '() 'prior ref)]
                 [next (put (change s 'incoming pending) 'stock
                         (map (lambda (b) (if (equal? target (get b 'lot)) (put b 'quality "pending") b)) (get s 'stock)))])
            (revise-record next 'quality-issues (put q 'executions (cons entry (get q 'executions)))
                           employee ref 'quality-disposition-started target)))))
  (define (reopen f s id prior reason employee ref)
    (define q (record-of s 'quality-issues id prior '("review" "implementation" "closed")))
    (assurance-actor f s employee 'quality) (meaningful! reason)
    (revise-record s 'quality-issues
      (put q 'phase "investigation" 'reason reason 'root_cause "" 'disposition "" 'investigator ""
             'reviewer "" 'approved_ms #f 'approved_seq #f 'evidence "")
      employee ref 'quality-investigation-reopened reason))
  (define (verify f s id prior evidence employee ref reason)
    (define q (record-of s 'quality-issues id prior '("implementation")))
    (assurance-actor f s employee 'reviewer) (meaningful! reason)
    (require! (not (member employee (list (get q 'author) (get q 'investigator)))) "结案须独立验证")
    (require! (quality-resolved? s q evidence employee) "缺少适用于本对象、审批后的实际处置结果" id evidence)
    (revise-record s 'quality-issues (put q 'phase "closed" 'closed_ms (get s 'time)
                                           'evidence evidence 'verifier employee)
                   employee ref 'quality-issue-closed reason))
  (define (quality-review-command f s cmd)
    (define (invoke fn n)
      (require! (= n (length (cdr cmd))) "质量审理参数不符") (apply fn f s (cdr cmd)))
    (case (car cmd)
      [(open-quality) (invoke (lambda (f s id kind target reason employee ref)
                              (open-quality-issue f s id kind target reason employee ref #f)) 6)]
      [(investigate-quality) (invoke investigate 6)]
      [(review-quality) (invoke review 6)]
      [(execute-quality) (invoke execute 5)]
      [(reopen-quality) (invoke reopen 5)]
      [(verify-quality) (invoke verify 6)]
      [else (error 'factory "未知质量审理动作" (car cmd))])))
