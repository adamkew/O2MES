;; A read-only window onto a local collector. All cursors are source ordinals,
;; never offsets into the much longer sequence of derived domain events.
(library (mes shadow evidence)
  (export shadow-evidence)
  (import (chezscheme) (swish json) (only (swish db) with-db execute-sql SQLITE_OPEN_READONLY)
          (only (swish digest) bytevector->hex-string)
          (only (mes journal) checked-batches) (only (mes engine) replay-shadow-batches)
          (only (mes factory model) get require!)
          (only (mes factory manifest) factory-manifest)
          (only (mes metamodel) read-one)
          (mes shadow model) (mes shadow domain) (only (mes shadow run) session?))

  (define (scalar rows)
    (require! (and (pair? rows) (null? (cdr rows))) "找不到该条观测")
    (vector-ref (car rows) 0))
  (define (read-payload s) (read-one (open-input-string s) 'shadow))
  (define (integer-field input key fallback lo hi)
    (let ([x (json:ref input key fallback)])
      (require! (and (fixnum? x) (<= lo x hi)) "观测范围无效" key)
      x))
  (define (json-event event)
    (map (lambda (x) (if (symbol? x) (symbol->string x) x)) event))
  (define (observation-record batch)
    (apply
      (lambda (first t id cmd events)
        (let ([o (car events)])
          (require! (and (eq? (car o) 'observed) (eq? (car cmd) 'observe)
                         (equal? id (cadr cmd)) (equal? id (cadr o))
                         (= t (div (cadddr o) 1000))) "观测与事件不匹配")
          (json:make-object [number (caddr o)] [key id] [time_us (cadddr o)]
            [type (list-ref o 4)] [fact (symbol->string (list-ref o 5))]
            [first first] [last (+ first (length events) -1)]
            [raw (strict-json (caddr cmd))] [events (map json-event (cdr events))])))
      batch))
  (define (batch-range sql first end)
    (checked-batches (- first 1) end
      (sql "SELECT first_seq,time_ms,request_id,command,event_count FROM requests
             WHERE first_seq BETWEEN ? AND ? ORDER BY first_seq" first end)
      (sql "SELECT seq,time_ms,request_id,kind,payload FROM events
             WHERE seq BETWEEN ? AND ? ORDER BY seq" first end)))

  ;; An unknown upstream proof is not a failed manufacturing rule. Separate
  ;; these from deviations without relying on the ten-item report cache.
  (define (issues sql end input limit)
    (define code (json:ref input 'code ""))
    (define offset (integer-field input 'offset 0 0 (greatest-fixnum)))
    (define matches 0)
    (define found '())
    (for-each
      (lambda (row)
        (let* ([evt (read-payload (vector-ref row 0))]
               [missing (eq? (car evt) 'projection-check)]
               [reason (if missing (list-ref evt 4) (cadr evt))])
          (when (and (or (not missing) (memq reason '(wait-unknown machine-unknown)))
                     (or (equal? code "") (equal? code (symbol->string reason))))
            (when (<= offset matches (+ offset limit -1))
              (let* ([first (vector-ref row 1)]
                     [entry (observation-record (car (batch-range sql first (+ first (vector-ref row 2) -1))))])
                (set! found (cons (json:extend-object entry
                              [code (symbol->string reason)] [unknown missing]
                              [detail (if missing (format "~a · ~a → ~a" (cadr evt) (caddr evt) (cadddr evt))
                                          (caddr evt))]) found))))
            (set! matches (+ matches 1)))))
      (sql "SELECT e.payload,r.first_seq,r.event_count FROM events e
            JOIN requests r ON e.request_id=r.request_id
            WHERE e.seq<=? AND e.kind IN ('deviation','projection-check') ORDER BY e.seq" end))
    (json:make-object [matches matches] [records (reverse found)] [offset offset]))

  ;; Keep each physical visit paired with its opening evidence. Profiles
  ;; never impute duration to a missing start, an open visit or a point.
  (define (profile-samples sql end input)
    (define starts (make-hashtable string-hash string=?))
    (define groups (make-hashtable equal-hash equal?))
    (define threshold (json:ref input 'threshold #f))
    (define (sample key value n)
      (when (and (real? value) (finite? value))
        (let ([v (hashtable-ref groups key (vector 0 0 value value 0 #f))])
          (vector-set! v 0 (+ 1 (vector-ref v 0)))
          (vector-set! v 1 (+ value (vector-ref v 1)))
          (vector-set! v 2 (min value (vector-ref v 2)))
          (vector-set! v 3 (max value (vector-ref v 3)))
          (when (and threshold (> value threshold))
            (vector-set! v 4 (+ 1 (vector-ref v 4)))
            (unless (vector-ref v 5) (vector-set! v 5 n)))
          (hashtable-set! groups key v))))
    (require! (or (not threshold) (and (real? threshold) (finite? threshold))) "阈值必须是有限数值")
    (for-each
      (lambda (row)
        (let* ([e (read-payload (vector-ref row 0))] [n (caddr (read-payload (vector-ref row 1)))])
          (case (car e)
            [(visit-opened) (hashtable-set! starts (cadr e) e)]
            [(visit-closed)
             (let ([start (hashtable-ref starts (cadr e) #f)])
               (require! (and start (equal? (caddr e) (caddr start))
                              (equal? (cadddr e) (list-ref start 4))
                              (= (- (list-ref e 7) (list-ref start 8)) (list-ref e 9)))
                         "加工访问缺少配对开工" n)
               (sample (list "visit" (cadddr start) (cadddr e)) (list-ref e 9) n)
               (hashtable-delete! starts (cadr e)))]
            [(observed)
             (let* ([raw (strict-json (caddr (read-payload (vector-ref row 2))))]
                    [p (json:ref raw 'payload #f)])
               (when (json:object? p)
                 (sample (list "point" (json:ref p 'address "") (json:ref p 'unit ""))
                         (json:ref p 'value #f) n)))])))
      (sql "SELECT e.payload,o.payload,CASE WHEN e.kind='observed' THEN r.command END
            FROM events e JOIN requests r ON r.request_id=e.request_id
            JOIN events o ON o.seq=r.first_seq WHERE e.seq<=? AND
            (e.kind IN ('visit-opened','visit-closed') OR (e.kind='observed' AND e.payload LIKE '% sample)'))
            ORDER BY e.seq" end))
    (let ([keys (list-sort (lambda (a b) (string<? (format "~s" a) (format "~s" b)))
                           (vector->list (hashtable-keys groups)))])
      (json:make-object [open (hashtable-size starts)]
        [series (map (lambda (key)
                       (let ([v (hashtable-ref groups key #f)])
                         (json:make-object [kind (car key)] [scope (cadr key)] [step (caddr key)]
                           [count (vector-ref v 0)] [mean (inexact (/ (vector-ref v 1) (vector-ref v 0)))]
                           [min (vector-ref v 2)] [max (vector-ref v 3)]
                           [above (vector-ref v 4)] [first_above (vector-ref v 5)]))) keys)])))

  (define (inspect-stream sql session text input)
    (define action (ref input 'action))
    (define limit (integer-field input 'limit 20 1 64))
    (define last (car (sql "SELECT first_seq,event_count,request_id FROM requests ORDER BY first_seq DESC LIMIT 1")))
    (define head (scalar (sql "SELECT last_seq FROM stream WHERE id=1")))
    (define last-observation (read-payload (scalar (sql "SELECT payload FROM events WHERE seq=?" (vector-ref last 0)))))
    (define total (caddr last-observation))
    (define id (vector-ref last 2))
    (define run (substring id 0 (- (string-length id) (string-length (number->string total)) 1)))
    (define identity (bytevector->hex-string (string->utf8 (string-append text run)) 'sha1))
    (define through (integer-field input 'through total 1 total))
    (define (at n)
      (car (sql "SELECT first_seq,event_count FROM requests WHERE request_id=?" (format "~a:~a" run n))))
    (define (boundary n) (let ([r (at n)]) (+ (vector-ref r 0) (vector-ref r 1) -1)))
    (define end (boundary through))
    (define (read-page)
      (let* ([start (integer-field input 'start (max 1 (+ through 1 (- limit))) 1 through)]
             [finish (min through (+ start limit -1))]
             [rows (map observation-record (batch-range sql (vector-ref (at start) 0) (boundary finish)))])
        (require! (equal? (map (lambda (r) (ref r 'number)) rows)
                          (map (lambda (i) (+ i start)) (iota (+ 1 (- finish start))))) "原始观测序号不连续")
        (json:make-object [records rows])))
    (define (audit)
      (define model (read-payload text))
      (define advance (shadow-advance (check-definition model)))
      (let loop ([state initial-shadow] [n 0])
        (if (= n through)
            (json:make-object [summary (shadow-summary model session state)])
            (let* ([next (min through (+ n 512))]
                   [batches (batch-range sql (+ 1 (shadow-sequence state)) (boundary next))]
                   [verified (replay-shadow-batches state shadow-sequence advance (lambda args (void)) batches)])
              (require! (= (get verified 'n) next) "复算观测数不一致")
              (loop verified next)))))
    (define (model-info)
      (let* ([model (read-payload text)] [compiled (check-definition model)] [f (caddr compiled)])
        (json:make-object [observation (caddr (car compiled))]
          [rules (map cdr (cddr (cadr compiled)))]
          [manifest (and f (factory-manifest f))])))
    (require! (and (= head (boundary total)) (eq? (car last-observation) 'observed)
                   (equal? id (cadr last-observation))) "影子日志尾部不完整")
    (require! (equal? (json:ref input 'identity identity) identity) "会话模型或运行批次已改变，请重新连接")
    (let ([result (cond [(equal? action "feed") (read-page)]
                        [(equal? action "issues") (issues sql end input limit)]
                        [(equal? action "profile") (profile-samples sql end input)]
                        [(equal? action "model") (model-info)]
                        [(equal? action "audit") (audit)]
                        [else (error 'shadow "未知旁路查询")])])
      (json:extend-object result [ok #t] [session session] [identity identity] [run run]
        [total total] [through through] [sequence end] [time_us (cadddr last-observation)])))

  (define (shadow-evidence root input)
    (define session (ref input 'session))
    (require! (session? session) "无效旁路会话")
    (let* ([dir (path-build root session)] [file (path-build dir "journal.db")]
           [model (path-build dir "model.scm")])
      (require! (and (not (file-symbolic-link? dir)) (file-directory? dir)
                     (for-all (lambda (f) (and (not (file-symbolic-link? f)) (file-regular? f))) (list file model)))
                "找不到旁路会话")
      (with-db [db file SQLITE_OPEN_READONLY]
        (define (sql query . args) (apply execute-sql db query args))
        (sql "BEGIN")
        (let* ([stored (scalar (sql "SELECT model FROM stream WHERE id=1 AND mode='shadow' AND schema_version=3 AND manifest=''"))]
               [frozen (call-with-input-file model get-string-all)])
          (require! (or (equal? (string-append stored "\n") frozen)
                        (equal? (read-payload stored) (read-payload frozen))) "会话与冻结模型不匹配")
          (inspect-stream sql session stored input)))))
)
