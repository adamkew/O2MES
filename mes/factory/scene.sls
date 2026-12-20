(library (mes factory scene)
  (export scene-state)
  (import (mes factory unit-history) (chezscheme) (swish json) (mes factory model) (mes factory flow)
          (only (mes factory operations) location-of)
          (only (mes factory resources) working-ms)
          (only (mes factory mom states) machine-state attempt-phase))

  ;; Single read model for a committed command in either clock domain.
  ;; Empty machine means "not assigned", never the first idle machine.
  (define (scene-state f s)
    ;; One drive per occupied machine, even for a batch of many lots.
    ;; No binding survives an explicit release. A token is never an ACK.
    (define (drive r)
      (let* ([id (get r 'machine)]
             [state (machine-state r (assoc id (get s 'offline)))])
        (json:make-object [machine id] [token (get r 'token)] [equipment state]
          [working_ms (working-ms s r)] [active (equal? state "Execute")])))
    (define (lot l)
      (define op (op-of f l))
      (define r (find (lambda (r) (member (get l 'id) (get r 'members))) (get s 'runs)))
      ;; The visit can remain active after an explicit resource release.
      (define released (and r (not (member (get r 'machine) (get r 'assets)))))
      (unit-wip-info l (json:make-object [id (get l 'id)] [sku (get l 'sku)] [qty (get l 'qty)]
        [order (get l 'order)] [step (operation-name op)] [recipe (get l 'recipe)]
        [pool (operation-machine-pool op)] [reason (get l 'reason)]
        [detail (if (equal? (get l 'reason) "") "" (get l 'detail))]
        [state (if r (attempt-phase r) (symbol->string (get l 'phase)))]
        [move (and (assq 'transport l)
                   (let* ([m (get l 'transport)]
                          [lane (find (lambda (x) (equal? (get m 'lane) (get x 'id))) (factory-lanes f))])
                     (json:make-object [lane (get m 'lane)]
                       [travel_ms (get lane 'ms)] [paused_ms (and (assq 'paused m) (get m 'paused))] [vehicle (get m 'vehicle)] [from (get m 'from)] [to (get m 'to)]
                       [start (get m 'start)] [due (get m 'due)] [token (get m 'token)])))]
        [token (and r (get r 'token))] [machine (and r (not released) (get r 'machine))]
        [released (and released (get r 'machine))])))
    ;; Aggregate reserved slices by location AND material, never add units
    ;; of different products. Keep held stock separately within on-hand.
    (define (add bins b)
      (let ([qty (get b 'qty)])
        (if (zero? qty) bins
            (let* ([key (list (location-of f b) (get b 'sku))]
                   [hit (assoc key bins)] [held (if (get b 'held) qty 0)])
              (if hit
                  (begin (set-car! (cdr hit) (+ qty (cadr hit)))
                         (set-car! (cddr hit) (+ held (caddr hit))) bins)
                  (cons (list key qty held) bins))))))
    (json:make-object [seq (get s 'seq)] [lots (map lot (get s 'lots))]
      [drives (map drive (filter (lambda (r) (member (get r 'machine) (get r 'assets)))
                                 (get s 'runs)))]
      [bins (map (lambda (x)
                   (json:make-object [bin (caar x)] [sku (cadar x)] [qty (cadr x)] [held (caddr x)]))
                 (fold-left add '() (get s 'stock)))]
      [offline (map car (get s 'offline))])))
