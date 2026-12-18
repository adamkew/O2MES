#!chezscheme
(import (chezscheme))
(define root (getenv "O2MES_ROOT"))
(library-directories (list root (path-build root ".runtime/adamkew-swish/build/release/lib")))
(import (mes shadow model) (mes shadow run) (only (swish erlang) match))
(define data (or (getenv "O2MES_SHADOW_DIR") (path-build root ".runtime/shadow")))
(define (main args)
  (match args
    [("audit" ,session) (audit-shadow data session)]
    [("list") (shadow-catalog data)]
    [("synthetic" ,session ,layout "-")
     (run-shadow data session (definition "synthetic" (synthetic-routes layout)) '("-") #f)]
    [("synthetic" ,session ,layout ,dir)
     (run-shadow data session (definition "synthetic" (synthetic-routes layout))
       (map (lambda (name) (path-build dir name)) '("events.jsonl" "oht.jsonl"))
       (read-json (path-build dir "manifest.json")))]
    [("pyscfab" ,session ,dataset ,path)
     (run-shadow data session (definition "pyscfab" (pyscfab-routes dataset)) (list path) #f)]
    [(,source ,session ,path) (guard (member source '("industrial" "machining")))
     (run-shadow data session (definition source '()) (list path) #f)]
    [,_ (error 'shadow "expected synthetic SESSION LAYOUT OUTPUT_DIR | pyscfab SESSION DATASET FILE | machining|industrial SESSION FILE | audit SESSION | list")]))
(guard (e [else (if (condition? e) (display-condition e (current-error-port)) (write e (current-error-port)))
                (newline (current-error-port)) (exit 1)])
  (display (render (main (command-line-arguments)))) (newline))
