(library (mes metamodel)
  (export compile-schema read-schema schema-name schema-version schema-entities
          schema-entity entity-id entity-label entity-node entity-fields entity-children
          manufacturing validate-instance valid-id? read-one)
  (import (chezscheme))

  ;; The schema language has a rooted containment tree. References may
  ;; point into sibling collections here or in an enclosing scope.
  (define-record-type schema (fields name version definitions))
  (define-record-type entity (fields id label notation attributes collections))
  ;; Both factories and the editor use the same schema for the life of the
  ;; process. A mutable source form or an exported list is never its storage.
  (define (copy-form x)
    (cond [(pair? x) (map copy-form x)]
          [(string? x) (string->immutable-string x)]
          [else x]))
  (define (schema-entities s) (list-copy (schema-definitions s)))
  (define (entity-node e) (copy-form (entity-notation e)))
  (define (entity-fields e) (copy-form (entity-attributes e)))
  (define (entity-children e) (copy-form (entity-collections e)))
  (define (schema-entity schema name)
    (find (lambda (e) (eq? name (entity-id e))) (schema-definitions schema)))

  (define (valid-id? value)
    (and (string? value) (<= 1 (string-length value) 100)
         (let ([chars (string->list value)])
           (and (not (for-all char-whitespace? chars))
                (not (exists (lambda (c) (eq? (char-general-category c) 'Cc)) chars))))))
  (define (nat? n) (and (fixnum? n) (<= 0 n 2147483647)))
  ;; Keep integer fields lossless across the JSON editor. Cardinalities
  ;; and schema revisions still use nat? and individual ranges still apply.
  (define (field-integer? n)
    (and (integer? n) (exact? n) (<= -9007199254740991 n 9007199254740991)))
  (define (scalar? type value)
    (cond
      [(memq type '(id text)) (valid-id? value)]
      [(eq? (car type) 'integer) (and (field-integer? value) (<= (cadr type) value (caddr type)))]
      [else (valid-id? value)]))
  (define (unique? keys)
    (or (null? keys) (and (not (member (car keys) (cdr keys))) (unique? (cdr keys)))))
  (define (valid-type? type)
    (or (memq type '(id text))
        (and (list? type) (pair? type)
          (case (car type)
            [(integer) (and (= (length type) 3) (for-all field-integer? (cdr type))
                            (<= (cadr type) (caddr type)))]
            [(ref) (and (pair? (cdr type)) (unique? (cdr type))
                        (for-all (lambda (v) (or (symbol? v) (valid-id? v))) (cdr type)))]
            [else #f]))))
  ;; Optional graph notation: renderer plus event/label pairs and forbidden
  ;; destinations. A wildcard lets the instance define its own event names.
  (define (check-node spec)
    (unless (and (list? spec) (>= (length spec) 3)
                 (memq (cadr spec) '(machine decision))
                 (or (equal? (cddr spec) '(*))
                     (and (for-all (lambda (x) (and (list? x) (>= (length x) 2)
                                                     (for-all valid-id? x))) (cddr spec))
                          (unique? (map car (cddr spec))))))
      (error 'metamodel "invalid node notation"))
    spec)
  (define (parse-entity x)
    (unless (and (list? x) (>= (length x) 4) (eq? (car x) 'entity)
                 (symbol? (cadr x)) (valid-id? (caddr x)))
      (error 'metamodel "expected (entity key label ...)"))
    (let* ([name (cadr x)] [first (cadddr x)]
           [node (and (pair? first) (eq? (car first) 'node) (check-node first))]
           [items (if node (cddddr x) (cdddr x))])
      (define (field? f)
        (unless (and (list? f) (memv (length f) '(4 5)) (symbol? (cadr f))
          (case (car f)
            [(field) (and (valid-id? (caddr f)) (valid-type? (cadddr f))
                          (or (= (length f) 4)
                              (and (not (eq? 'id (cadddr f)))
                                   (scalar? (cadddr f) (list-ref f 4)))))]
            [(contains) (and (= (length f) 5) (symbol? (caddr f)) (nat? (cadddr f))
                             (let ([n (list-ref f 4)])
                               (or (eq? '* n) (and (nat? n) (>= n (cadddr f))))))]
            [else #f]))
          (error 'metamodel "invalid attribute or containment" name))
        (eq? (car f) 'field))
      (let-values ([(fields children) (partition field? items)])
        (unless (and (pair? items) (unique? (map cadr items))
                     (or (not node) (and (pair? fields) (eq? (cadddr (car fields)) 'id))) (equal? items (append fields children))
                     (or (null? fields) (null? (filter (lambda (f) (= (length f) 5))
                                                      (cdr (reverse fields)))))
                     (or (null? children) (for-all (lambda (f) (= (length f) 4)) fields))
                     (for-all (lambda (f) (not (eq? 'id (cadddr f))))
                              (if (pair? fields) (cdr fields) '())))
          (error 'metamodel "duplicate key, misplaced id or non-trailing default" name))
        (make-entity name (copy-form (caddr x)) (copy-form node)
                     (copy-form fields) (copy-form children)))))
  (define (compile-schema datum)
    (unless (and (list? datum) (>= (length datum) 4) (eq? 'metamodel (car datum))
                 (symbol? (cadr datum)) (nat? (caddr datum)) (positive? (caddr datum)))
      (error 'metamodel "expected (metamodel name version entities ...)"))
    (let* ([entities (map parse-entity (cdddr datum))]
           [s (make-schema (cadr datum) (caddr datum) entities)]
           [seen '()])
      (define (walk e scope)
        (unless (and e (not (memq (entity-id e) seen)))
          (error 'metamodel "unknown, repeated or cyclic containment"))
        (set! seen (cons (entity-id e) seen))
        (let ([visible (append (map caddr (entity-children e)) scope)])
          (for-each
            (lambda (f)
              (let ([t (cadddr f)])
                (when (and (pair? t) (eq? (car t) 'ref))
                  (for-each
                    (lambda (ref)
                      (when (symbol? ref)
                        (let ([target (schema-entity s ref)])
                          (unless (and target (memq ref visible) (pair? (entity-fields target))
                                       (eq? (cadddr (car (entity-fields target))) 'id))
                            (error 'metamodel "unresolvable reference" (entity-id e) ref)))))
                    (cdr t)))))
            (entity-fields e))
          (for-each (lambda (child) (walk (schema-entity s (caddr child)) visible))
                    (entity-children e))))
      (walk (car entities) '())
      (unless (= (length seen) (length entities))
        (error 'metamodel "disconnected or duplicate entities"))
      s))

  ;; A first pass indexes all direct children before validating references.
  ;; No eval, loaded procedure, or traversal of arbitrary scalar contents.
  (define (validate-instance schema datum)
    (define (bad msg . args) (apply error 'compile-model msg args))
    (define (validate e x scope)
      (define tag (entity-id e))
      (define fields (entity-attributes e))
      (define children (entity-collections e))
      (unless (and (pair? x) (list? x) (eq? tag (car x)))
        (bad "unexpected entity, expected" tag))
      (let* ([args (cdr x)] [n (length fields)]
             [args (if (and (= (length args) (- n 1))
                            (= (length (car (reverse fields))) 5))
                       (append args (cddddr (car (reverse fields)))) args)])
        (unless (>= (length args) n) (bad "missing attributes" tag))
        (let ([groups (make-eq-hashtable)] [indexes (make-eq-hashtable)])
          (define (lookup type id)
            (if (string? type) (equal? type id)
                (exists (lambda (table)
                          (let ([ids (hashtable-ref table type #f)])
                            (and ids (hashtable-contains? ids id))))
                        (cons indexes scope))))
          (define (attr f v)
            (let ([t (cadddr f)])
              (unless (scalar? t v) (bad "invalid attribute" tag (cadr f) t))
              (when (and (pair? t) (eq? (car t) 'ref))
                (unless (= 1 (length (filter (lambda (k) (lookup k v)) (cdr t))))
                  (bad "unknown or ambiguous reference" tag (cadr f) v)))
              (if (string? v) (string->immutable-string v) v)))
          (define (group c)
            (let* ([k (caddr c)] [xs (reverse (hashtable-ref groups k '()))]
                   [max (list-ref c 4)] [e (schema-entity schema k)])
              (unless (and (>= (length xs) (cadddr c)) (or (eq? max '*) (<= (length xs) max)))
                (bad "invalid number of children" tag k))
              (map (lambda (v) (validate e v (cons indexes scope))) xs)))
          (for-each
            (lambda (c)
              (let* ([k (caddr c)] [fs (entity-attributes (schema-entity schema k))])
                (hashtable-set! groups k '())
                (when (and (pair? fs) (eq? (cadddr (car fs)) 'id))
                  (hashtable-set! indexes k (make-hashtable string-hash string=?)))))
            children)
          (for-each
            (lambda (v)
              (unless (and (pair? v) (list? v) (hashtable-contains? groups (car v)))
                (bad "unexpected child" tag))
              (let* ([k (car v)] [ids (hashtable-ref indexes k #f)])
                (when ids
                  (unless (and (pair? (cdr v)) (valid-id? (cadr v))) (bad "invalid identifier" k))
                  (when (hashtable-contains? ids (cadr v)) (bad "duplicate identifier" k (cadr v)))
                  (hashtable-set! ids (cadr v) #t))
                (hashtable-set! groups k (cons v (hashtable-ref groups k '())))))
            (list-tail args n))
          (cons tag (append (map attr fields (list-head args n)) (apply append (map group children)))))))
    (validate (car (schema-entities schema)) datum '()))

  (define (read-one port origin)
    (let ([v (read port)])
      (unless (and (eof-object? (read port)) (eof-object? (lookahead-char port)))
        (error 'read-model "expected exactly one expression" origin))
      v))
  (define (read-schema path)
    (compile-schema (call-with-input-file path (lambda (port) (read-one port path)))))
  (define manufacturing
    (read-schema (path-build (caar (library-directories)) "metamodels/manufacturing.scm"))))
