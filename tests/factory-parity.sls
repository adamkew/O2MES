;; One driver for every reference factory. Replay the simulated input stream
;; through the production JSON adapter on a separate clock and SQLite actor.
(library (tests factory-parity)
  (export register-parity! verify-variant-parity! verify-model-parity!)
  (import (chezscheme) (swish mat) (swish json) (tests support)
          (mes factory scene) (mes assets) (mes protocol) (mes workbench) (mes calendar)
          (mes engine) (mes journal) (mes factory model) (mes factory runtime)
          (mes factory evolution) (mes factory service) (mes factory analysis))

  (define (ref obj key) (json:ref obj key #f))
  (define (exercise f c path)
    (define (open mode) (open-journal ":memory:" (factory-datum f) mode))
    (with-journals ([sim (open 'simulation)] [live (open 'live)])
      (define now 0)
      (define sent '())
      (define batches 0)
      (define scenes '())
      (define (send t actions)
        (assert (= t now))
        (set! sent (append sent actions))
        actions)
      (define (boot) (restore-factory f live 'live (lambda () now) send))
      (define engine (boot))
      (define (post id cmd)
        (factory-request f live engine
          (render-json (json:make-object [id id] [command (cons (symbol->string (car cmd)) (cdr cmd))]))))
      (define expected (simulate-factory! f sim (read-scenario-port (open-input-string (ref c 'scenario)) path)))
      (define observations (journal-history sim))
      (define (compare state first t id cmd events)
        (assert (not (memq (car cmd) '(for-run samples feedback silent restart contact device expiry))))
        (set! now t)
        (let ([reply (post id cmd)])
          (assert (ref reply 'ok))
          (assert (not (ref reply 'duplicate)))
          (assert (= (ref reply 'first) first))
          (assert (= (ref reply 'last) (get state 'seq)))
          (assert (= (ref reply 'time_ms) t))
          (assert (equal? (ref reply 'dispatches) (map cdr (rows 'dispatched events))))
          (assert (equal? state (engine-state engine)))
          (assert (equal? (render-json (scene-state f state))
                          (render-json (scene-state f (engine-state engine)))))
          (set! scenes (cons (render-json (scene-state f state)) scenes))
          (set! batches (+ 1 batches))))
      (assert (equal? expected (replay-versioned f sim 'simulation compare)))
      (assert (equal? expected (engine-state engine)))
      (assert (equal? observations (journal-history live)))
      ;; Rebuild every pose clock from the production journal, including
      ;; equal timestamps, after the last command has been submitted.
      (set! scenes (reverse scenes))
      (replay-versioned f live 'live
        (lambda (s first time id cmd events)
          (assert (equal? (car scenes) (render-json (scene-state f s))))
          (set! scenes (cdr scenes))))
      (assert (null? scenes))
      (assert (equal? sent (apply append (map (lambda (b) (rows 'dispatched (list-ref b 4))) observations))))
      (assert (= batches (length observations)))
      (assert (= (ref (journal-manifest live) 'metamodel) 27))
      (assert (equal? (render-json (journal-manifest sim)) (render-json (journal-manifest live))))
      ;; Includes cases blocked before the very first dispatch.
      (let* ([before sent]
             [row (or (find (lambda (r) (pair? (rows 'dispatched (list-ref r 4)))) observations)
                      (car observations))])
        (set! engine (boot))
        (let ([dup (post (caddr row) (cadddr row))])
          (assert (and (ref dup 'ok) (ref dup 'duplicate) (null? (ref dup 'dispatches))))
          (assert (equal? before sent))
          (assert (equal? expected (engine-state engine)))
          (assert (equal? observations (journal-history live)))))
      (let ([s (factory-result f expected 'simulation sim)])
        (assert (equal? (ref c 'expect) (map (lambda (k) (ref s k)) '(fulfilled serial reworked scrap))))
        (assert (pair? (ref c 'checks)))
        (assert (for-all (lambda (x) (ref x 'pass)) (check-facts c s)))
        (mat:add-annotation!
          (json:make-object [scenario path] [events (get expected 'seq)] [batches batches]
            [checks (ref c 'checks)] [reworked (ref s 'reworked)] [scrap (ref s 'scrap)]
            [dispatches (length sent)] [serial (get expected 'serial)] [fulfilled (ref s 'fulfilled)]
            [manifest (journal-manifest live)])))))

  ;; Independently authored models have no installed catalog entry. Keep
  ;; their assertions separate from the required reference-factory count.
  (define (verify-model-parity! f scenario expect checks)
    (exercise f (json:make-object [scenario (format "~s" scenario)] [expect expect] [checks checks])
              (factory-name f)))

  ;; Run the same production adapter and frozen acceptance checks against a
  ;; composed variant without counting it as another catalog scenario.
  (define (verify-variant-parity! f reference scene)
    (let ([c (find (lambda (c) (equal? (ref c 'id) scene)) (ref (asset reference) 'cases))])
      (assert c)
      (exercise f c (ref c 'path))))

  (define (register-parity! reference required)
    (define t (asset reference))
    (define f (project-model (ref t 'source)))
    (define cases (ref t 'cases))
    ;; A deleted reference input or catalog entry is a test failure, not
    ;; 37 passing tests. Additional registered scenes run automatically.
    (unless (and (factory-operations f) (factory-execution f)
                 (for-all (lambda (id) (member id (map (lambda (c) (ref c 'id)) cases))) required))
      (error 'parity "reference contract incomplete" reference))
    (for-each (lambda (c)
                (let ([id (ref c 'id)])
                  (add-mat (string->symbol id) '(factory parity replay)
                    (lambda () (exercise f c (ref c 'path))))))
              cases)))
