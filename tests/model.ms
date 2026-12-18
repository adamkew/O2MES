(import (chezscheme) (swish mat) (mes model))

(define (check label actual expected)
  (unless (equal? actual expected)
    (error 'model-test "unexpected value" label actual expected)))

(define (rejected-by? who thunk)
  (guard (e [(and (who-condition? e) (eq? (condition-who e) who)) #t])
    (thunk)
    #f))

(define sample
  '(plant "一号线" 2
     (route "座" (step "粗铣" "铣床" 300) (step "检验" "质检台" 1))
     (resource "质检台" 1)
     (route "盖" (step "粗铣" "铣床" 50))
     (resource "铣床" 2)))
(define canonical
  '(plant "一号线" 2
     (resource "质检台" 1)
     (resource "铣床" 2)
     (route "座" (step "粗铣" "铣床" 300) (step "检验" "质检台" 1))
     (route "盖" (step "粗铣" "铣床" 50))))

(mat plant-round-trip (schema)
  (define m (compile-model sample))
  (check 'plant (list (model-name m) (model-version m)) '("一号线" 2))
  (check 'resource-order (map resource-id (model-resources m)) '("质检台" "铣床"))
  (check 'capacity (resource-capacity (model-resource m "铣床")) 2)
  (check 'route-order (map route-id (model-routes m)) '("座" "盖"))
  (check 'steps (map (lambda (s) (list (step-id s) (step-resource s) (step-duration s)))
                     (route-steps (model-route m "座")))
         '(("粗铣" "铣床" 300) ("检验" "质检台" 1)))
  (check 'unknown-resource (model-resource m "车床") #f)
  (check 'unknown-route (model-route m "A") #f)
  (check 'canonical (model->datum m) canonical)
  (check 'round-trip (model->datum (compile-model (model->datum m))) canonical))

(mat immutable-model-views (schema)
  ;; A caller cannot change another consumer's routing through mutable lists/ids.
  (let ([id (string-copy "资源")])
    (let ([model (compile-model
                   `(plant "A" 2147483647 (resource ,id 1)
                           (route "r" (step "s" ,id 2147483647))))])
      (string-set! id 0 #\Z)
      (set-car! (model-resources model) #f)
      (set-car! (route-steps (model-route model "r")) #f)
      (check 'copy (model->datum model)
             '(plant "A" 2147483647 (resource "资源" 1)
                     (route "r" (step "s" "资源" 2147483647)))))))

(mat identifier-boundaries (schema)
  (check 'max-length (valid-id? (make-string 100 #\x)) #t)
  (for-each (lambda (id) (check 'invalid-id (valid-id? id) #f))
            (list 'a 1 "" " 　" "a\nb" "a\x0;b" "a\x7f;b" (make-string 101 #\x))))

(define (invalid datum)
  (check 'invalid-model (rejected-by? 'compile-model (lambda () (compile-model datum))) #t))

(mat invalid-declarations (schema)
  (for-each invalid
    '(() (plant) (factory "A" 1) (plant "A" 1)
      (plant "A" 1 (resource "X" 1))
      (plant "A" 1 (route "R" (step "S" "X" 1)))
      (plant "" 1 (resource "X" 1) (route "R" (step "S" "X" 1)))
      (plant "A" 1 (resource x 1) (route "R" (step "S" "X" 1)))
      (plant "A" 1 (resource "X" 1) (route "R"))
      (plant "A" 1 (resource "X" 1) (route "R" (step "S" "Y" 1)))
      (plant "A" 1 (resource "X" 1) (route "R" (step "S" "X" 1) (step "S" "X" 2)))
      (plant "A" 1 (resource "X" 1) (resource "X" 2) (route "R" (step "S" "X" 1)))
      (plant "A" 1 (resource "X" 1) (route "R" (step "S" "X" 1)) (route "R" (step "T" "X" 2)))
      (plant "A" 1 (resource "X" 1) (route "R" (step "S" "X" 1 #t)))
      (plant "A" 1 (resource "X" 1) (route "R" (call "S" "X" 1)))
      (plant "A" 1 (resource "X" 1) (route "R" (step "S" "X" 1)) (exit 0))
      (plant "A" 1 (resource "X" 1) . 2))))

(mat numeric-bounds (schema)
  (for-each (lambda (n)
              (invalid `(plant "A" ,n (resource "X" 1) (route "R" (step "S" "X" 1))))
              (invalid `(plant "A" 1 (resource "X" ,n) (route "R" (step "S" "X" 1))))
              (invalid `(plant "A" 1 (resource "X" 1) (route "R" (step "S" "X" ,n)))))
            '(0 -1 1/2 1.0 2147483648 #f)))

(mat cyclic-data (schema)
  (invalid (read (open-input-string "#1=(plant \"A\" 1 . #1#)")))
  (invalid (read (open-input-string "(plant \"A\" 1 (resource \"X\" 1) (route \"R\" #1=(step . #1#)))"))))

(define (from-file suffix)
  (let ([path (path-build (or (getenv "TMPDIR") "/tmp")
                          (format "mes-model-~a.scm" (get-process-id)))])
    (call-with-output-file path (lambda (out) (write sample out) (display suffix out)))
    (dynamic-wind void (lambda () (read-model path)) (lambda () (delete-file path)))))

(mat single-expression-file (schema)
  (check 'file (model->datum (from-file " ; comment\n")) canonical)
  (for-each
    (lambda (suffix)
      (check 'extra-data (rejected-by? 'read-model (lambda () (from-file suffix))) #t))
    '(" (plant \"B\" 1)" " #!eof (exit 0)")))
