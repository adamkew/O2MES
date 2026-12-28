;; Refactor a proven object, not a spelling. Step names keep their additional
;; rule/selector review in engineering-references. Verify the entire link graph
;; after rebuilding, including edges that were NOT rewritten.
(library (mes engineering-refactor)
  (export renamable? rename-patches! relocated verify-relocation!)
  (import (chezscheme) (mes engineering-index) (only (mes factory model) get))
  (define (renamable? tag)
    (and (id-field? tag) (eq? 'id (cadar (node-fields tag)))
         ;; Opt in, never expose a new identity (e.g. a credential, pinned
         ;; standard, site or external document) just because it has an id.
         (memq tag '(recipe op part pool asset shift place lane area unit-definition
                     unit-stage unit-input unit-output unit-instance invoke-unit
                     workflow stage strategy policy define-rule define-application))))
  (define (relocated path name)
    (define size (length path))
    (define head (append (list-head path (- size 1)) (list (list (car (list-ref path (- size 1))) name))))
    (lambda (p) (if (and (>= (length p) size) (equal? (list-head p size) path))
                    (append head (list-tail p size)) p)))
  (define (rename-patches! g path name patches)
    (define target (index-node g path))
    (define old (get (get target 'attrs) 'id))
    (define (replace n key)
      (hashtable-update! patches (get n 'native) (lambda (xs) (cons (cons key name) xs)) '()))
    (unless (and (renamable? (get target 'tag)) (not (member name '("-" "@factory")))
                 (not (index-node g ((relocated path name) path))))
      (error 'refactor "标识受保护、保留或已占用" name))
    (replace target 'id)
    (for-each (lambda (link)
      (when (eq? 'shared (get link 'kind)) (error 'refactor "不能独占改写共享选择器" path))
      (replace (index-node g (get link 'source)) (get link 'field))) (incoming g path))
    ;; Unclassified text can be a rule operand, an indirect station binding,
    ;; or an external code. Protect both old matches and future captures.
    (for-each (lambda (n)
      (let ([p (get n 'path)])
        (for-each (lambda (f)
          (let ([k (cadr f)])
            (when (and (eq? (cadddr f) 'text) (not (memq k '(label title instruction)))
                       (member (get (get n 'attrs) k) (list old name))
                       (not (exists (lambda (edge) (eq? k (get edge 'field))) (outgoing g p))))
              (error 'refactor "未判定文本可能引用原名或捕获新名，须人工核对" p k))))
          (node-fields (get n 'tag))))) (index-nodes g)))
  (define (verify-relocation! g h translate)
    (define (links graph p move)
      (map (lambda (x) (list (get x 'field) (get x 'kind) (move (get x 'target)))) (outgoing graph p)))
    (unless (= (length (index-nodes g)) (length (index-nodes h))) (error 'refactor "改名改变了模型结构"))
    (for-each (lambda (n)
      (let* ([p (get n 'path)] [q (translate p)])
        (unless (and (index-node h q) (equal? (links g p translate) (links h q values)))
          (error 'refactor "改名导致引用丢失、重定向或捕获" p)))) (index-nodes g))))
