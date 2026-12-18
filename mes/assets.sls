;; Paths and acceptance criteria come only from the installed local catalog.
(library (mes assets)
  (export templates asset template-list check-facts)
  (import (chezscheme) (swish json) (only (swish erlang) match) (mes protocol))
  ;; A correct finished count can hide a wrong BOM, skipped measurement
  ;; or missing recovery. Check the frozen case against committed facts.
  (define (check-facts c result)
    (define (field x k) (json:ref x k #f))
    (map (lambda (check)
           (match check
             [(,kind ,key ,expected)
              (let ([n (cond
                         [(equal? kind "consumed")
                          (let ([part (find (lambda (row) (equal? key (field row 'sku)))
                                           (field result 'materials))])
                            (and part (field part 'consumed)))]
                         [(equal? kind "events")
                          (length (filter (lambda (e) (equal? key (car (field e 'event))))
                                          (field result 'events)))]
                         [else (error 'studio "未知验收指标" kind)])])
                (json:make-object [metric kind] [key key] [expected expected] [actual n]
                  [pass (eqv? expected n)]))]))
         (json:ref c 'checks '())))
  (define (source relative)
    (call-with-input-file (string-append "examples/" relative) get-string-all))
  (define (load-template t)
    (define (entry row)
      (let* ([id (car row)] [path (string-append (json:ref t 'suite #f) "/" id ".scm")]
             [script (source path)]
             [line (get-line (open-input-string script))])
        (json:make-object [id id] [path (string-append "examples/" path)] [scenario script] [expect (cdr row)]
          [checks (json:ref (json:ref t 'checks (json:make-object)) (string->symbol id) '())]
          [title (substring line 3 (string-length line))])))
    (let ([cases (map entry (json:ref t 'expectations #f))])
      (json:make-object [ok #t] [id (json:ref t 'id #f)] [name (json:ref t 'name #f)]
        [focus (json:ref t 'focus #f)] [approval (json:ref t 'approval #f)] [source (source (json:ref t 'model #f))]
        [selected (json:ref (car cases) 'id #f)] [cases cases])))
  (define templates (map load-template (json:ref (parse-json (source "catalog.json")) 'templates #f)))
  (define (asset id)
    (or (find (lambda (x) (equal? (json:ref x 'id #f) id)) templates)
        (error 'studio "找不到模型资产" id)))
  (define (template-list)
    (json:make-object [ok #t] [templates (map (lambda (t)
      (json:make-object [id (json:ref t 'id #f)] [name (json:ref t 'name #f)]
        [count (length (json:ref t 'cases #f))])) templates)])))
