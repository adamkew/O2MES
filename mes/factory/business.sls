;; The authoring language is data. A compiler extension is trusted Scheme;
;; a released factory contains no procedures, source paths or host bindings.
(library (mes factory business)
  (export expand-libraries compile-business check-bound-application rules-pass? failed-rules effect-command action-arguments
          protocol-catalog standard-catalog approved-standard? standard-successor? capability-signatures
          definition-key definition-dependencies action-input-contract)
  (import (chezscheme) (mes factory data) (mes factory organization) (only (mes metamodel) read-one schema-entity entity-fields entity-children)
          (only (swish digest) bytevector->hex-string))

  ;; Import once, before schema validation. Canonical source, Studio, release
  ;; packages and journals all retain the expanded, self-contained definitions.
  (define catalog
    (delay (let ([path (path-build (caar (library-directories)) "metamodels/business.scm")])
             (let ([libs (call-with-input-file path (lambda (p) (read-one p path)))])
               (require! (= (length libs) (length (distinct (map car libs)))) "标准库编号重复")
               libs))))
  (define (protocol? lib) (eq? (caadr lib) 'protocol))
  ;; The registry chooses a trusted entity, never a reducer. The schema
  ;; must authorize the exact id, parent and positional arguments.
  (define (protocol-info lib)
    (define id (car lib))
    (define key (cadadr lib))
    (define kind (list-ref (cadr lib) 3))
    (define parent (if (member kind '("operations" "execution")) (string->symbol kind) 'op))
    (define fields (entity-fields (schema-entity factory-schema key)))
    (require! (and (exists (lambda (c) (eq? key (caddr c))) (entity-children (schema-entity factory-schema parent)))
                   (equal? (cadddr (car fields)) `(ref ,id))) "协议登记与元模型不一致" id key)
    (row 'id (string-copy id) 'key key 'name (string-copy (caddr (cadr lib)))
         'kind (string-copy kind) 'parent parent 'parameters (map cadr (cdr fields))
         'contract (string-copy (list-ref (cadr lib) 4))))
  (define (protocol-catalog) (map protocol-info (filter protocol? (force catalog))))
  (define definition-kinds '(define-rule define-quality-rule define-operation define-application))
  (define (definition-key form)
    (and (pair? form) (memq (car form) definition-kinds) (pair? (cdr form)) (string? (cadr form))
         (list (car form) (cadr form))))
  ;; Follow typed references only. Labels, literals and a homonymous input
  ;; are not links. Used on trusted modules or validated canonical forms.
  (define (definition-dependencies form)
    (define (walk x)
      (define fields (entity-fields (schema-entity factory-schema (car x))))
      (define (link field value)
        (let ([type (cadddr field)])
          (and (pair? type) (eq? (car type) 'ref)
               (let ([target (find (lambda (k) (memq k definition-kinds)) (cdr type))])
                 (and target (list target value))))))
      (append (filter values (map link fields (list-head (cdr x) (length fields))))
              (apply append (map walk (list-tail (cdr x) (length fields))))))
    (distinct (walk form)))
  (define (predecessor lib) (and (eq? 'supersedes (caadr lib)) (cadadr lib)))
  (define (library-forms lib) (if (predecessor lib) (cddr lib) (cdr lib)))
  ;; Packages are closed: importing a second package must not accidentally
  ;; repair a dangling dependency. Check the catalog only on explicit use.
  (define (checked-forms lib)
    (define forms (library-forms lib))
    (define keys (map definition-key forms))
    (define roots (filter (lambda (k) (and k (memq (car k) '(define-application define-quality-rule)))) keys))
    (require! (and (for-all values keys) (= (length keys) (length (distinct keys))) (= 1 (length roots)))
              "标准包需要唯一入口和互不重复的定义" (car lib))
    (for-each (lambda (form)
                (for-each (lambda (k)
                            (require! (member k keys) "标准包引用未提供的定义" (car lib) (definition-key form) k))
                          (definition-dependencies form))) forms)
    (let loop ([current lib] [seen '()])
      (when (predecessor current)
        (let ([prior (assoc (predecessor current) (force catalog))])
          (require! (and prior (not (protocol? prior)) (not (memq prior seen))
                         (member (car roots) (map definition-key (library-forms prior))))
                    "标准包升级前驱缺失、循环或入口不一致" (car current) (predecessor current))
          (loop prior (cons current seen)))))
    forms)
  ;; Fingerprint the *resolved* core, including every transitive rule,
  ;; ordered argument mapping, role and emitted fact, before site overlays.
  (define (fingerprint id core)
    (parameterize ([print-length #f] [print-level #f] [print-unicode #t] [print-graph #f])
      ;; Same display fingerprint as the Swish release manifest. Approval
      ;; compares the full definition graph, never just this identifier.
      (string-append "sha1:" (bytevector->hex-string
        (string->utf8 (format "~s" (list 'station-standard-v1 id core))) 'sha1))))
  ;; Diagnose before expansion erases ownership. Only explicit imports
  ;; establish provenance; never infer it from a name or matching text.
  (define (link-imports local libraries origins)
    (define owners (make-hashtable equal-hash equal?))
    (define (register lib)
      (for-each (lambda (form)
        (let* ([key (definition-key form)] [prior (hashtable-ref owners key #f)])
          (when prior
            (let* ([upgrade (and (not (eq? prior 'local))
                                 (or (equal? (car prior) (predecessor lib)) (equal? (car lib) (predecessor prior))))]
                   [ids (if (eq? prior 'local) (list (car lib)) (list (car prior) (car lib)))]
                   [overlap (filter (lambda (k) (eq? prior (hashtable-ref owners k #f)))
                                    (map definition-key (library-forms lib)))])
              (error 'factory
                (format "~a 与 ~a 同时定义 ~a ~a。~a"
                        (if (eq? prior 'local) "工程正文" (car prior)) (car lib) (car key) (cadr key)
                        (if upgrade "请选用一个版本，已绑定工序请核对整包升级。" "请核对定义来源，不允许覆盖。"))
                (append (row 'code 'standard-name-conflict 'packages ids 'definition (cadr key)
                             'entity (symbol->string (car key)) 'local (eq? prior 'local) 'upgrade upgrade
                             'duplicates (map (lambda (k) (list (symbol->string (car k)) (cadr k))) overlap))
                        (cdr (assq lib origins))))))
          (hashtable-set! owners key lib))) (library-forms lib)))
    (for-each (lambda (x) (let ([k (definition-key x)]) (when k (hashtable-set! owners k 'local)))) local)
    (for-each register libraries)
    (append local (apply append (map library-forms libraries))))

  (define station-access
    (let ([access (find (lambda (f) (eq? (cadr f) 'access)) (entity-fields (schema-entity factory-schema 'station-standard)))])
      (cdr (cadddr access))))
  (define (expand-libraries source)
    (define origins '())
    (define (include! lib location)
      (unless (assq lib origins) (set! origins (cons (cons lib location) origins))))
    ;; Record the first source site deterministically; map does not promise
    ;; a left-to-right order of evaluation in Scheme.
    (define (in-order proc xs)
      (reverse (fold-left (lambda (out x) (cons (proc x) out)) '() xs)))
    (define (resolve x location)
      (define id (and (pair? (cdr x)) (cadr x)))
      (define lib (and (string? id) (assoc id (force catalog))))
      (define (reject reason expected)
        (error 'factory (format "标准 ~a ~a：~a" (if (string? id) id "-")
                               (cond [(equal? reason "wrong-scope") "绑定位置不符，应为"]
                                     [(equal? reason "wrong-arguments") "参数不符，应依次提供"]
                                     [else "未登记，请核对"]) expected)
               (append (row 'code 'invalid-standard-use 'standard (and (string? id) id)
                            'reason reason 'expected expected) location)))
      (unless lib (reject "unknown-package" "目录中的标准编号"))
      (when (and (eq? (car x) 'use-library) (pair? (cddr x)))
        (reject "wrong-arguments" '("id")))
      (cond [(protocol? lib)
             (let* ([p (protocol-info lib)] [key (get p 'key)] [params (get p 'parameters)]
                    [args (cddr x)] [n (length params)])
               (unless (equal? (get location 'scope) (get p 'kind)) (reject "wrong-scope" (get p 'kind)))
               (unless (and (>= (length args) n)
                            (for-all (lambda (x)
                                       (and (pair? x) (exists (lambda (c) (eq? (car x) (caddr c)))
                                                              (entity-children (schema-entity factory-schema key)))))
                                     (list-tail args n)))
                 (reject "wrong-arguments" (map symbol->string params)))
               (list (cons key (cdr x))))]
            [(eq? (car x) 'use-library) (force packages) (include! lib location) '()]
            [(not (assq 'step location)) (reject "wrong-scope" "op")]
            [else
             (unless (or (null? (cddr x))
                         (and (member (caddr x) station-access)
                              (for-all (lambda (p) (and (pair? p) (eq? (car p) 'station-panel))) (cdddr x))))
               (reject "wrong-arguments" (format "可选的执行方式 ~a，后接本站 station-panel" station-access)))
             (include! lib location)
             (let ([pkg (find-id (force packages) id)])
               (list (get pkg 'binding)
                     (cons* 'station-standard id (get pkg 'digest) (if (null? (cddr x)) '("inherit") (cddr x)))))]))
    (define (expand-at x n location)
      (define (child y)
        (if (and (list? y) (pair? y) (eq? (car y) 'apply-standard)) (resolve y location) (list y)))
      (append (list-head x n) (apply append (in-order child (list-tail x n)))))
    (define (expand x)
      (cond [(and (pair? x) (list? x) (eq? 'use-library (car x)))
             (resolve x (row 'scope "factory")) #f]
            [(and (list? x) (>= (length x) 4) (eq? 'operations (car x))) (expand-at x 4 (row 'scope "operations"))]
            [(and (list? x) (>= (length x) 5) (eq? 'execution (car x))) (expand-at x 5 (row 'scope "execution"))]
            [(and (list? x) (>= (length x) 3) (eq? 'recipe (car x)))
             (append (list-head x 3)
               (in-order
                 (lambda (op)
                   (if (and (list? op) (>= (length op) 8) (eq? 'op (car op))
                            (string? (cadr x)) (string? (cadr op)) (string? (caddr op)))
                       (expand-at op 8 (row 'recipe (cadr x) 'step (cadr op) 'scope (caddr op))) op))
                 (cdddr x)))]
            [else (require! x "无效的工厂定义") x]))
    (if (and (list? source) (>= (length source) 3) (eq? 'factory (car source)))
        (let ([local (filter values (in-order expand (cdddr source)))])
          (append (list-head source 3)
            (if (null? origins) local
                (link-imports local (filter (lambda (lib) (assq lib origins)) (force catalog)) origins)))) source))

  ;; A capability declaration is both its static signature and its lowering.
  ;; Worker, WIP and dispatch are lexical bindings, never client input fields.
  ;; Each parameter declares its role, wire type and source policy. Only
  ;; design values may be literals. observed? marks the two strict count
  ;; checks (including barcode vs text), not permission to bind constants.
  (define-record-type capability (fields command from to parameters bindings observed?))
  (define-syntax capabilities
    (syntax-rules ()
      [(_ (verb from to observed? ((role type policy) ...) arg ...) ...)
       (list (make-capability 'verb from to '((role type policy) ...) '(arg ...) observed?) ...)]))
  (define primitives
    (capabilities
      ;; command       from         to         observed?  inputs → kernel argument bindings
      (ack            "dispatched" "accepted" #f () token)
      (check-wip      "accepted"   "accepted" #t
        ((wip barcode observation) (pieces positive observation) (receipt text evidence)) token 0 1 2)
      (bind-unit      "accepted"   "accepted" #f
        ((uid text observation) (receipt text evidence)) token 0 worker 1)
      (fit-input      "accepted"   "accepted" #f
        ((slot positive design) (station text observation) (lot text observation)
         (component text observation) (receipt text evidence)) token 0 1 2 3 worker 4)
      (scan-material  "accepted"   "accepted" #f
        ((lot text observation) (amount positive observation) (receipt text evidence)) token lot 0 1 worker 2)
      (divert         "accepted"   "retired"  #f
        ((reason text design) (receipt text evidence)) token worker 0 1)
      (begin-work     "accepted"   "running"  #f () token)
      (consume-input  "running"    "running"  #f
        ((lot text observation) (amount positive observation) (receipt text evidence)) token lot 0 1 worker 2)
      (check-output   "running"    "running"  #t
        ((wip barcode observation) (pieces positive observation) (receipt text evidence)) token 0 1 2)
      (finish-work    "running"    "retired"  #f () token)))
  (define (capability-signatures)
    (map (lambda (s)
           (row 'command (symbol->string (capability-command s))
                'from (string-copy (capability-from s)) 'to (string-copy (capability-to s))
                'types (map (lambda (p) (symbol->string (cadr p))) (capability-parameters s))
                'roles (map (lambda (p) (symbol->string (car p))) (capability-parameters s))
                'policies (map (lambda (p) (symbol->string (caddr p))) (capability-parameters s))
                'observed (capability-observed? s))) primitives))
  (define (signature name)
    (let ([verb (string->symbol name)])
      (or (find (lambda (s) (eq? verb (capability-command s))) primitives)
          (error 'factory "未注册的制造能力" name))))
  ;; For validated definitions, compare call positions by meaning, not by
  ;; label. Prepending another effect does not renumber the original inputs.
  (define (action-input-contract form)
    (define action (entity form))
    (define effects (get (car (get action 'transactions)) 'effects))
    (define (input i)
      (define (uses e)
        (define command (get e 'command))
        (filter values
          (map (lambda (a p)
                 (and (equal? "input" (get a 'source)) (equal? (get a 'value) (get i 'id))
                      (list command (symbol->string (car p)) (symbol->string (caddr p)))))
               (get e 'arguments) (capability-parameters (signature command)))))
      (row 'id (get i 'id) 'type (get i 'type) 'uses (apply append (map uses effects))))
    (map input (get action 'inputs)))
  (define (effect-command effect run values)
    (define spec (signature (get effect 'command)))
    (define args (map (lambda (a) (if (assq 'index a) (list-ref values (get a 'index)) (get a 'value)))
                      (get effect 'arguments)))
    (cons (capability-command spec)
      (map (lambda (a)
             (case a [(worker token) (get run a)] [(lot) (car (get run 'members))] [else (list-ref args a)]))
           (capability-bindings spec))))
  (define (action-arguments action xs)
    (define inputs (get action 'inputs))
    (require! (and (= (length xs) (length inputs))
                   (for-all (lambda (i v)
                              (if (equal? "positive" (get i 'type)) (and (fixnum? v) (<= 1 v 2147483647))
                                  (and (string? v) (not (equal? v "-"))))) inputs xs))
              "制造动作参数不完整或类型错误" (get action 'id))
    xs)

  (define (entity x) (project-entity factory-schema x))
  (define (find-id xs name)
    (or (find (lambda (x) (equal? (get x 'id) name)) xs) (error 'factory "未绑定的制造定义" name)))
  (define (decimal-integer s)
    (let ([n (string->number s 10)])
      (and (fixnum? n) (<= -2147483648 n 2147483647) (equal? (number->string n) s) n)))
  (define (compile-test x)
    (define fact (string->symbol (get x 'fact)))
    (define v (get x 'value))
    (define numeric? (memq fact '(qty failed measured pendingSlots pendingScans pendingManual)))
    (require! (or numeric? (member (get x 'compare) '("=" "!="))) "只有数值事实允许顺序比较" fact)
    (case fact
      [(state) (require! (member v '("dispatched" "accepted" "running")) "未知动作源状态" v)]
      [(sampling) (require! (member v '("sample" "all" "batch")) "未知检验方式" v)])
    (put x 'value
      (cond [numeric? (or (decimal-integer v) (error 'factory "应为十进制整数" v))]
            [(memq fact '(identified frozen verified))
             (require! (member v '("true" "false")) "布尔条件须为 true 或 false" fact) (equal? v "true")]
            [else v])))
  (define (compare-value test facts)
    (matches-value? test (get facts (string->symbol (get test 'fact)))))
  (define (matches-value? test a)
    (let ([b (get test 'value)])
      (case (string->symbol (get test 'compare))
        [(=) (equal? a b)] [(!=) (not (equal? a b))] [(<) (< a b)] [(<=) (<= a b)] [(>) (> a b)] [(>=) (>= a b)]
        [else (error 'factory "未知的条件运算符")])))
  ;; Topological IR: a shared predicate is evaluated once, even in diamonds.
  (define (rules-pass? plan facts) (null? (failed-rules plan facts)))
  (define (failed-rules plan facts)
    (failed-roots plan (lambda (test) (compare-value test facts))))
  (define (failed-roots plan passes?)
    (define answers (make-hashtable string-hash string=?))
    (define (answer name) (hashtable-ref answers name #f))
    (for-each
      (lambda (r)
        (let ([tests (map passes? (get r 'tests))]
              [prior (map answer (get r 'dependencies))])
          (hashtable-set! answers (get r 'id)
            ((if (equal? (get r 'mode) "all") for-all exists) values (append tests prior)))))
      (get plan 'rules))
    ;; Only report failed roots. In an `any` clause a false dependency is
    ;; not by itself a reason to block the action.
    (remp answer (get plan 'roots)))
  (define (distinct xs)
    (define seen (make-hashtable equal-hash equal?))
    (filter (lambda (x) (and (not (hashtable-contains? seen x)) (begin (hashtable-set! seen x #t) #t))) xs))
  ;; A frame is one observation BEFORE a transaction. Only immutable
  ;; dispatch values are shared by an ack and an accepted-state start.
  ;; Never merge the rule DAGs: even the same rule can see different facts.
  (define dispatch-keys '(qty machine worker))
  (define-record-type frame (fields plans tests fixed floor))
  (define (observe edge binding floor)
    (let* ([plans (list (get edge 'predicate) (get edge 'guard))]
           [rules (apply append (map (lambda (p) (get p 'rules)) plans))])
      (make-frame plans (apply append (map (lambda (r) (get r 'tests)) rules))
                  (put binding 'state (get edge 'from)) floor)))
  (define (reads? frame key)
    (exists (lambda (t) (equal? (get t 'fact) (symbol->string key))) (frame-tests frame)))

  ;; Partial assignments optimistically pass unknown tests. The all/any
  ;; DAG is monotone, so a failed prefix can never be repaired by more facts.
  ;; #f = abstract witness, a list = proven conflict, unknown = budget.
  (define (transition-conflict frames resources)
    ;; Each variable has one binding identity, independent of its test
    ;; operator or threshold. A local variable belongs to exactly one frame.
    (define (variable f k) (cons (and (not (memq k dispatch-keys)) f) k))
    (define (terms f)
      (filter values
        (map (lambda (t)
               (let ([k (string->symbol (get t 'fact))])
                 (and (not (assq k (frame-fixed f))) (cons (variable f k) (get t 'value)))))
             (frame-tests f))))
    (define (possible? facts)
      (define (holds? f)
        (define (passes? t)
          (let* ([k (string->symbol (get t 'fact))]
                 [a (or (assq k (frame-fixed f)) (assoc (variable f k) facts))])
            (or (not a) (matches-value? t (cdr a)))))
        (for-all (lambda (p) (null? (failed-roots p passes?))) (frame-plans f)))
      (for-all holds? frames))
    (define (candidates var vals)
      (define key (cdr var))
      (cond [(assq key resources) =>
             ;; Only = and != are legal on IDs. All unmentioned eligible
             ;; IDs have one truth vector; don't invent one if none exist.
             (lambda (entry)
               (distinct (map (lambda (id) (and (member id vals) id)) (cdr entry))))]
            [(boolean? (car vals)) '(#f #t)]
            [(number? (car vals))
             ;; Split at every threshold (from BOTH edges) and successor.
             (let ([lo (case key [(qty) 1] [(pendingScans) (frame-floor (car var))] [else 0])])
               (cons lo (apply append (map (lambda (n) (if (< n lo) '() (list n (+ n 1)))) vals))))]
            [else (cons #f vals)])) ; #f represents any unmentioned text
    (define known
      (distinct (apply append (map (lambda (f)
        (filter (lambda (k) (and (not (eq? k 'state)) (reads? f k))) (map car (frame-fixed f)))) frames))))
    (define (domains rest reject)
      (if (null? rest) '()
          (let ([var (caar rest)])
            (let-values ([(same other) (partition (lambda (term) (equal? (car term) var)) rest)])
              (let ([xs (distinct (candidates var (map cdr same)))])
                (unless (exists (lambda (v) (possible? (list (cons var v)))) xs) (reject (list (cdr var))))
                (cons (cons var xs) (domains other reject)))))))
    (call/1cc
      (lambda (return)
        (define (reject keys) (return (distinct (append known keys))))
        (unless (possible? '()) (return (if (null? known) '(state) known)))
        (let* ([ds (domains (apply append (map terms frames)) reject)]
               [ordered (list-sort (lambda (a b) (< (length a) (length b))) ds)]
               [size (apply + (map (lambda (f) (length (frame-tests f))) frames))]
               [budget (min 4096 (div 1000000 (+ 1 size)))])
          (define (search facts rest)
            (or (null? rest)
                (exists (lambda (v)
                          (when (zero? budget) (return 'unknown))
                          (set! budget (- budget 1))
                          (let ([next (cons (cons (caar rest) v) facts)])
                            (and (possible? next) (search next (cdr rest)))))
                        (cdar rest))))
          (when (and (pair? ds) (pair? (cdr ds)) (not (search '() ordered)))
            (reject (map cdar ds)))
          #f))))

  (define (edge-details edge)
    (row 'action (get edge 'id) 'from (get edge 'from)
         'requirements (get (get edge 'predicate) 'roots) 'guards (get (get edge 'guard) 'roots)))
  (define (check-transition! app edge . binding)
    (let ([keys (transition-conflict (list (observe edge '() 0)) '())])
      (when (pair? keys)
        (error 'factory (format "应用 ~a 的动作 ~a 在 ~a 状态下无法同时满足前提与守卫，请核对 ~a 条件"
                                app (get edge 'id) (get edge 'from) keys)
               (append (row 'code 'impossible-transition 'application app
                            'fact (if (null? (cdr keys)) (car keys) 'combined) 'facts keys)
                       (edge-details edge) binding))))
    edge)

  ;; Necessary conditions for ONE uninterrupted dispatch with a fresh kit.
  ;; No manufacturing state is advanced. A frame observes the count BEFORE
  ;; its transaction; only dispatch keys persist across observations.
  (define (manual-completion-notices context site edges routes direct? observation resources)
    (define lines (filter (lambda (x) (equal? "manual" (caddr x))) (get site 'inputTimings)))
    ;; Each distinct material needs a source. Each cleared source costs
    ;; at least one whole per-piece increment, as does every debit effect.
    (define minimum (length lines))
    (define maximum (total (map cadr lines)))
    (define (commands e) (map (lambda (v) (get v 'command)) (get e 'effects)))
    (define (debits e) (length (filter (lambda (v) (equal? v "consume-input")) (commands e))))
    (define (finish? e) (and (member "finish-work" (commands e)) #t))
    (define (running? e) (equal? "running" (get e 'from)))
    (define running (filter running? edges))
    (define (needs-device-gap? e)
      ;; A controlled start, manual confirmation and device completion
      ;; require separate receipts. Never assume a binding is installed.
      (and e (if (running? e) (and (finish? e) (positive? (debits e)))
                 (or (finish? e) (positive? (debits e))))))
    (define (thresholds e)
      (apply append (map (lambda (t)
        (if (equal? "pendingManual" (get t 'fact))
            (let ([n (get t 'value)]) (list n (+ n 1))) '())) (frame-tests (observation e)))))
    ;; Descending [low, high] intervals, including a singleton for zero.
    ;; All count tests agree within a band. Use its low end for the least
    ;; work left and its high end for the easiest transition INTO it. This
    ;; over-approximates progress; an open band is never proof of success.
    (define (bands)
      (let ([cuts (append (list minimum) (cdr (iota (+ 2 (apply max 1 (map debits edges)))))
                          (apply append (map thresholds edges)))])
        (let loop ([xs (list-sort < (distinct (filter (lambda (n) (<= 1 n maximum)) cuts)))]
                   [lo 0] [out '()])
          (if (null? xs) (cons (list lo maximum) out)
              (loop (cdr xs) (car xs) (cons (list lo (- (car xs) 1)) out))))))
    (define (notice code reason ranges device?)
      (define (roots k) (distinct (apply append (map (lambda (e) (get (get e k) 'roots)) edges))))
      (list (append context
        (row 'code code 'reason reason 'scope "fresh-dispatch" 'deviceOnly device?
             'manualParts (map car lines) 'manualRanges ranges
             'directDebit (direct? "consume-input") 'directFinish (direct? "finish-work")
             'actions (map (lambda (e) (get e 'id)) edges)
             'manualEffects (map (lambda (e) (list (get e 'id) (get e 'from) (debits e) (finish? e))) edges)
             'requirements (roots 'predicate) 'guards (roots 'guard)))))
    (define (check levels device?)
      (call/1cc (lambda (stop)
        (define budget 512)
        (define started? #f)
        (define settled? #f)
        (define (unknown) (stop (notice 'indeterminate-manual-completion "search-budget" '() device?)))
        (define (extend e n prior)
          (if (not e) prior
              (let* ([base (observation e)]
                     ;; Only an actual start can precede a successful running
                     ;; debit/report. Do not back-propagate these conditions
                     ;; to an ack or an atomic start's pre-transaction guard.
                     [fixed (if (running? e)
                                (put (frame-fixed base) 'pendingScans 0 'pendingSlots 0 'verified #t)
                                (frame-fixed base))]
                     [f (make-frame (frame-plans base) (frame-tests base)
                                    (put fixed 'pendingManual n) (frame-floor base))]
                     [frames (cons f prior)])
                (when (zero? budget) (unknown))
                (set! budget (- budget 1))
                (case (transition-conflict frames resources)
                  [(unknown) (unknown)]
                  [(#f) (if (exists (lambda (k) (reads? f k)) dispatch-keys) frames prior)]
                  [else #f]))))
        (define (continue bands left prior)
          (let ([n (caar bands)])
            (and (>= left n)
                 (if (and (positive? n) (direct? "consume-input"))
                     ;; No application edge may debit in this case.
                     (continue '((0 0)) (- left n) prior)
                     (begin
                       (when (zero? n) (set! settled? #t))
                       (or (and (zero? n) (direct? "finish-work"))
                           (exists (lambda (e) (advance e bands left prior #f)) running)))))))
        ;; k positive debits can clear AT MOST k slices. A partial debit
        ;; may leave its source open. Within-band running loops only spend
        ;; budget and add constraints, so relax them away. A start cannot
        ;; be skipped: it may enter running without clearing any source.
        (define (after-debits bands left frames start? k)
          (let ([floor (- (caar bands) k)])
            (let loop ([bs (if start? bands (cdr bands))])
              (and (pair? bs) (>= (cadar bs) floor)
                   (or (continue bs (- left k) frames) (loop (cdr bs)))))))
        (define (advance e bands left prior start?)
          (define n (caar bands))
          (define k (if e (debits e) 0))
          (define end? (and e (finish? e)))
          (and (not (and device? (needs-device-gap? e)))
               (<= k left) (or (positive? n) (zero? k))
               (or (not end?) (<= n k))
               (let ([frames (extend e n prior)])
                 (when (and start? frames) (set! started? #t))
                 (and frames
                      (cond [end? #t]
                            [(zero? k) (and start? (continue bands left frames))]
                            [else (after-debits bands left frames start? k)])))))
        (define (blocked? bands)
          (set! started? #f) (set! settled? #f)
          (not (exists (lambda (path)
                         (let ([prior (extend (car path) (caar bands) '())])
                           (and prior (advance (cdr path) bands maximum prior #t)))) routes)))
        (define (add-range band failed)
          (if (and (pair? failed) (= (+ 1 (cadr band)) (caar failed)))
              (cons (list (car band) (cadar failed)) (cdr failed)) (cons band failed)))
        (when (> (length levels) 64) (unknown))
        (let loop ([bs levels] [failed '()] [open? #f] [reason #f])
          (cond [(< (caar bs) minimum)
                 (if (null? failed) '()
                     (notice (if open? 'conditional-manual-completion 'manual-completion-conflict)
                             reason failed device?))]
                [(blocked? bs)
                 (let ([why (cond [device? "device-sequence"] [(not started?) "start-condition"]
                                  [settled? "finish-condition"] [else "manual-settlement"])])
                   (loop (cdr bs) (add-range (car bs) failed) open?
                         (if (or (not reason) (equal? reason why)) why "multiple-conditions")))]
                [else (loop (cdr bs) failed #t reason)])))))
    (if (or (null? lines) (and (direct? "consume-input") (direct? "finish-work")
                               (not (exists (lambda (e) (reads? (observation e) 'pendingManual)) edges))))
        '()
        (let* ([levels (bands)] [normal (check levels #f)])
          (if (and (get site 'deviceStart) (exists needs-device-gap? edges)
                   (or (null? normal) (eq? 'conditional-manual-completion (get (car normal) 'code))))
              (let ([device (check levels #t)])
                (if (and (pair? normal) (pair? device)
                         (equal? (get (car normal) 'manualRanges) (get (car device) 'manualRanges)))
                    normal (append normal device)))
              normal))))

  ;; Only for linked, confirmed operations. Mirror check-action-boundary!:
  ;; ownership depends on ALL effects, not just the edges whose guards pass.
  ;; Before first start only ack advances the run. Count an atomic ack+start
  ;; directly; an accepted self-loop or a diversion cannot replace a start.
  (define (check-bound-application control sku recipe step programmed? resources site splittable?)
    (define app (get control 'application))
    (define station (row 'sku sku 'recipe recipe 'step step))
    ;; actions.facts: absence of a program means no readback is required.
    ;; With a program, verification may change between transactions.
    (define fixed (if programmed? station (put station 'verified #t)))
    (define context
      (append station (row 'application (get app 'id))
              (if (assq 'stationStandard control)
                  (row 'standard (get (get control 'stationStandard) 'id)) '())))
    (define edges (get app 'transitions))
    (define minimum (length (get site 'scanParts)))
    (define deferred? (get site 'deviceStart))
    (define (scans edge)
      (length (filter (lambda (e) (equal? "scan-material" (get e 'command))) (get edge 'effects))))
    (define (scan-context cut)
      (put site 'scanEffects (map (lambda (e) (list (get e 'id) (scans e))) cut)))
    ;; Guards see the state BEFORE the transaction. Each successful scan
    ;; consumes one pending source; a synchronous start requires none left.
    ;; A scan-only step (or a device permission) only needs a lower bound.
    (define (observation edge)
      (let ([k (scans edge)])
        (observe edge (if (or (zero? minimum) (and (starts? edge) (not deferred?)))
                          (put fixed 'pendingScans k) fixed) k)))
    (define (analyze edge)
      (define k (scans edge))
      (define base (observe edge fixed 0))
      ;; Preserve any prior conflict or unknown before narrowing a count.
      (or (transition-conflict (list base) resources)
          (cond [(and (zero? minimum) (positive? k)) '(pendingScans)]
                [(and (reads? base 'pendingScans)
                      (or (zero? minimum) (positive? k) (and (starts? edge) (not deferred?))))
                 (transition-conflict (list (observation edge)) resources)]
                [else #f])))
    (define (direct? verb) (not (member verb (get app 'commands))))
    (define (conflict edge) (cdr (assq edge results)))
    (define (possible? edge) (not (pair? (conflict edge))))
    (define (starts? edge)
      (exists (lambda (e) (equal? "begin-work" (get e 'command))) (get edge 'effects)))
    (define (dispatch? edge) (equal? "dispatched" (get edge 'from)))
    (define (accepts? edge) (and (dispatch? edge) (equal? "accepted" (get edge 'to))))
    (define results (map (lambda (e) (cons e (analyze e))) edges))
    (define acks (filter (lambda (e) (and (accepts? e) (possible? e))) edges))
    (define accepted? (or (direct? "ack") (pair? acks)))
    ;; This lower bound is for NEW material only. Never impose it on a
    ;; resumption edge. Independent scans may run before an accepted start;
    ;; even one possible loop keeps coverage open (not a liveness proof).
    (define progress?
      (or (direct? "scan-material")
          (exists (lambda (e) (and (equal? "accepted" (get e 'from)) (equal? "accepted" (get e 'to))
                                   (positive? (scans e)) (possible? e))) edges)))
    (define starts (filter (lambda (e) (and (starts? e) (or accepted? (dispatch? e)) (possible? e))) edges))
    (define direct-start? (and accepted? (direct? "begin-work")))
    ;; #f denotes an unowned direct command. Atomic ack+start stands alone;
    ;; a split path gets only its OWN ack's scan credit, never a rival's.
    (define (covers? ack start)
      (or deferred? (zero? minimum)
          (if (and start (dispatch? start)) (>= (scans start) minimum)
              (or progress? (>= (+ (if ack (scans ack) 0) (if start (scans start) 0)) minimum)))))
    (define (paths start)
      (let ([choices (if (or (direct? "ack") (and start (dispatch? start))) '(#f) acks)])
        (map (lambda (ack) (cons ack start)) (filter (lambda (a) (covers? a start)) choices))))
    (define routes (apply append (map paths (if direct-start? '(#f) starts))))
    ;; There are at most 24 transitions per application. Search alternatives
    ;; existentially. A budget gap keeps its path open but isn't a witness.
    (define (joint-conflict path)
      (let ([ack (car path)] [start (cdr path)])
        (and ack start (not (conflict ack)) (not (conflict start))
             (let* ([a (observation ack)] [b (observation start)]
                    [shared (filter (lambda (k) (and (reads? a k) (reads? b k))) dispatch-keys)])
               (and (pair? shared)
                    (let ([answer (transition-conflict (list a b) resources)])
                      (if (pair? answer) shared answer)))))))
    ;; Empty conflict list: no path even reached the joint check. Return
    ;; the first undecided pair separately for a precise, non-blocking notice.
    (define-values (joint uncertain)
      (let search ([paths routes] [failed '()] [pending #f])
        (if (null? paths)
            (values (and (not pending) (distinct failed)) pending)
            (let* ([path (car paths)] [result (joint-conflict path)])
              (cond [(not result) (values #f #f)]
                    [(eq? result 'unknown) (search (cdr paths) failed (or pending path))]
                    [else (search (cdr paths) (append result failed) pending)])))))
    (define (roots key cut)
      (distinct (apply append (map (lambda (e) (get (get e key) 'roots)) cut))))
    (define (scan-reason)
      (if (zero? minimum) "no-scan-input" "scan-count-conflict"))
    (define (notice result)
      (let ([conflict (cdr result)])
        (and conflict
             (append context (edge-details (car result))
                     (cond [(eq? conflict 'unknown) (row 'code 'indeterminate-bound-action 'reason "search-budget")]
                           [(memq 'pendingScans conflict)
                            (put (scan-context (list (car result))) 'code 'unreachable-bound-action
                                 'facts conflict 'reason (scan-reason))]
                           [else (row 'code 'unreachable-bound-action 'facts conflict)])))))
    (when joint
      (let* ([mismatch? (pair? joint)]
             [short? (and (not mismatch?) (or direct-start? (pair? starts)))]
             [cut (filter (cond [mismatch? (lambda (e) (or (accepts? e) (starts? e)))]
                                [short? (lambda (e) (or (starts? e) (positive? (scans e))))]
                                [accepted? starts?] [else dispatch?]) edges)]
             [actions (map (lambda (e) (get e 'id)) cut)]
             [collect (lambda (proc) (distinct (apply append (map proc cut))))]
             [failed (collect (lambda (e) (if (possible? e) '() (conflict e))))]
             [facts (distinct (append (if short? '(pendingScans) joint) failed))]
             [scan? (and (not mismatch?) (memq 'pendingScans facts))]
             [requirements (roots 'predicate cut)]
             [guards (roots 'guard cut)])
        (error 'factory (format "工艺 ~a（~a）工序 ~a 绑定应用 ~a 后没有可行的接单开工路径，请核对动作 ~a 的转换与条件 ~a~a"
                                recipe sku step (get app 'id) actions (distinct (append requirements guards))
                                (cond [mismatch? (format "，同一次派工的接单与开工条件不相容：~a" joint)]
                                      [scan? (format "，本站扫码物料 ~a，请核对投料时点、待扫条件及每次扫码数" (get site 'scanParts))]
                                      [else (format "，请核对工序事实 ~a" facts)]))
               (append context (row 'code 'blocked-start 'actions actions 'facts facts
                                    'from (if accepted? "accepted" "dispatched")
                                    'requirements requirements 'guards guards)
                       (cond [mismatch? (row 'reason "dispatch-conflict")]
                             [scan? (put (scan-context cut) 'reason (if short? "insufficient-scan-effects" (scan-reason)))]
                             [else '()])))))
    (append (filter values (map notice results))
            (manual-completion-notices context site
              (filter (lambda (e) (or (accepts? e) (starts? e) (equal? "running" (get e 'from)))) edges)
              routes direct? observation resources)
            (if uncertain
                (let ([pair (list (car uncertain) (cdr uncertain))])
                  (list (append context
                          (row 'code 'indeterminate-bound-action 'reason "search-budget"
                               'action (get (cdr uncertain) 'id) 'from "accepted"
                               'actions (map (lambda (e) (get e 'id)) pair)
                               'requirements (roots 'predicate pair) 'guards (roots 'guard pair))))) '())
            (if (and (not uncertain) (positive? minimum) (not (direct? "scan-material"))
                     (or deferred? (and splittable? (not progress?)))
                     (not (exists (lambda (r) (eq? (cdr r) 'unknown)) results)))
                (list (append context (scan-context (filter (lambda (e) (and (possible? e) (positive? (scans e)))) edges))
                              (row 'code 'conditional-scan-start 'reason (if deferred? "device-start" "source-slices"))))
                '())))
  (define (compile-business form)
    (define (definitions k) (map entity (rows k (cdddr form))))
    (define rules (definitions 'define-rule))
    (define (predicates names context)
      (define order '())
      (define (visit name path)
        (require! (not (member name path)) "业务规则循环引用" name path)
        (unless (exists (lambda (r) (equal? (get r 'id) name)) order)
          (let* ([r (find-id rules name)] [deps (map (lambda (d) (get d 'rule)) (get r 'dependencies))]
                 [tests (map compile-test (get r 'tests))])
            (require! (or (pair? tests) (pair? deps)) "空规则不能作为放行依据" name)
            (for-each (lambda (test)
                        (let ([k (get test 'fact)])
                          (require! (case context
                                      [(quality) (member k '("sampling" "failed" "measured" "qty"))]
                                      [(action) (not (member k '("sampling" "failed" "measured")))]
                                      [else #t]) "规则引用了该上下文不可见的事实" name k))) tests)
            (for-each (lambda (d) (visit d (cons name path))) deps)
            (set! order (cons (put r 'tests tests 'dependencies deps) order)))))
      (for-each (lambda (id) (visit id '())) names)
      (row 'roots names 'rules (reverse order)))
    (define quality
      (map (lambda (q) (put q 'predicate (predicates (list (get q 'condition)) 'quality)))
           (definitions 'define-quality-rule)))
    (define (compile-action a)
      (define id (get a 'id))
      (define inputs (get a 'inputs))
      (define used '())
      ;; Check bindings in source order across the whole transaction. A
      ;; receipt is consumed once, even if two effects use the same type.
      (define (ordered-map proc xs)
        (let loop ([rest xs] [index 1] [out '()])
          (if (null? rest) (reverse out)
              (loop (cdr rest) (+ index 1) (cons (proc (car rest) index) out)))))
      (define (effect e position)
        (define name (get e 'command))
        (define spec (signature name))
        (define params (capability-parameters spec))
        (define args (get e 'arguments))
        (define (argument arg index)
          (define param (list-ref params (- index 1)))
          (define role (car param))
          (define type (cadr param))
          (define policy (caddr param))
          (define v (get arg 'value))
          (define (reject reason message)
            (error 'factory (format "动作 ~a 第 ~a 步 ~a 的参数 ~a（~a）：~a" id position name index role message)
                   (row 'code 'invalid-action-argument 'action id 'command name 'effect position
                        'argument index 'parameter (symbol->string role) 'policy (symbol->string policy)
                        'reason reason)))
          (if (equal? "input" (get arg 'source))
              (let ([i (find (lambda (x) (equal? (get x 'id) v)) inputs)] [prior (assoc v used)])
                (unless i (reject "missing-input" "未声明对应的动作输入"))
                (when (and prior (or (eq? policy 'evidence) (not (eq? role (cdr prior)))))
                  (reject "shared-input" "凭据须独立，不同用途不能共用同一输入"))
                (unless (if (capability-observed? spec)
                            (equal? (symbol->string type) (get i 'type))
                            (eq? (eq? type 'positive) (equal? "positive" (get i 'type))))
                  (reject "input-type" "输入类型不匹配"))
                (set! used (cons (cons v role) used))
                (row 'index (- (length inputs) (length (memq i inputs)))))
              (begin
                (unless (eq? policy 'design)
                  (reject "input-required" "必须在办理时输入，不能用模型常量代填"))
                (let ([value (if (eq? type 'positive) (decimal-integer v) v)])
                  (unless (and value (if (string? value) (not (equal? value "-")) (positive? value)))
                    (reject "invalid-literal" "设计常量无效"))
                  (row 'value value)))))
        (require! (= (length args) (length params)) "制造能力参数数量错误" id name)
        (put e 'arguments (ordered-map argument args)))
      (define effects (ordered-map effect (get (car (get a 'transactions)) 'effects)))
      (define start (capability-from (signature (get (car effects) 'command))))
      (define end (fold-left (lambda (state e)
                              (let ([sig (signature (get e 'command))])
                                (require! (equal? state (capability-from sig)) "事务步骤的源状态不匹配" id (capability-command sig))
                                (capability-to sig))) start effects))
      (let ([verbs (map (lambda (e) (get e 'command)) effects)])
        (when (member "check-wip" verbs)
          (require! (equal? (car (if (equal? (car verbs) "ack") (cdr verbs) verbs)) "check-wip")
                    "核对在制须在赋号、投料和开工之前" id))
        (when (member "check-output" verbs)
          (require! (and (equal? start "running") (equal? (member "check-output" verbs) '("check-output" "finish-work")))
                    "出站点交必须在加工中核对并立即完工" id)))
      (require! (for-all (lambda (i) (assoc (get i 'id) used)) inputs) "动作有未使用的输入" id)
      (row 'id id 'revision (get a 'revision) 'inputs inputs 'effects effects 'from start 'to end
           'event (get (car (get a 'outputs)) 'name)
           'predicate (predicates (map (lambda (x) (get x 'rule)) (get a 'requirements)) 'action)))
    (define actions (map compile-action (definitions 'define-operation)))
    (define (compile-app app)
      (define (transition edge)
        (let ([a (find-id actions (get edge 'action))])
          (require! (and (equal? (get edge 'from) (get a 'from)) (equal? (get edge 'to) (get a 'to)))
                    "声明的状态转换与事务实际效果不符" (get a 'id))
          (check-transition! (get app 'id)
            (put a 'label (get edge 'label) 'instruction (get edge 'instruction)
                 'guard (predicates (map (lambda (x) (get x 'rule)) (get edge 'guards)) 'action)))))
      (define edges (map transition (get app 'transitions)))
      (define commands (apply append (map (lambda (a) (map (lambda (e) (get e 'command)) (get a 'effects))) edges)))
      (for-each (lambda (a) (require! (= 1 (length (filter (lambda (b) (equal? (get a 'id) (get b 'id))) edges)))
                                      "同一应用不能重复绑定动作" (get a 'id))) edges)
      (when (member "check-output" commands)
        (require! (for-all (lambda (a)
                             (let ([verbs (map (lambda (e) (get e 'command)) (get a 'effects))])
                               (or (not (member "finish-work" verbs)) (member "check-output" verbs)))) edges)
                  "点交应用不允许存在绕过核对的报工动作" (get app 'id)))
      (put app 'transitions edges 'commands commands))
    (define apps (map compile-app (definitions 'define-application)))
    (define (customize app site location)
      (define panels (get site 'panels))
      (define (adapt edge)
        (define p (find (lambda (x) (equal? (get edge 'id) (get x 'id))) panels))
        (if (not p) edge
            (let ([g (get p 'guard)] [base (get (get edge 'guard) 'roots)])
              (for-each (lambda (x) (find-id (get edge 'inputs) (get x 'id))) (get p 'captions))
              (check-transition! (get app 'id)
                (put edge 'label (get p 'label) 'instruction (get p 'instruction) 'captions (get p 'captions)
                          'guard (predicates (if (equal? g "-") base (append base (list g))) 'action))
                (cons 'standard (get site 'id)) (cons 'recipe (and (pair? location) (car location)))
                (cons 'step (and (pair? location) (cadr location)))))))
      (for-each (lambda (p) (find-id (get app 'transitions) (get p 'id))) panels)
      (put app 'transitions (map adapt (get app 'transitions))
               'role (if (equal? (get site 'access) "operator") "operator" (get app 'role))))
    (for-each (lambda (r) (predicates (list (get r 'id)) 'definition)) rules)
    (lambda (children control . location)
      (define q (assq 'quality-rule children))
      (define a (assq 'use-application children))
      (when q (require! (and control (equal? "sample" (get control 'sampling))) "检验升级规则只能绑定抽检工序"))
      (when a (require! control "作业应用需要受控执行"))
      (let* ([policy (and q (find-id quality (cadr q)))] [app (and a (find-id apps (cadr a)))]
             [site (and (assq 'station-standard children) (entity (assq 'station-standard children)))]
             [c (if q (put control 'qualityRule policy) control)]
             [c (if (assq 'kit-standard children) (put c 'kitStandard (entity (assq 'kit-standard children))) c)]
             [c (if (assq 'first-standard children) (put c 'firstStandard (entity (assq 'first-standard children))) c)])
        (when site
          (require! (and (or a q) (not (and a q))
                         (or a (and (null? (get site 'panels)) (equal? (get site 'access) "inherit")))
                         (equal? (get site 'digest) (fingerprint (get site 'id) (or app policy))))
                    "工序标准指纹与实际动作、依赖规则或授权不一致" (get site 'id)))
        (let ([c (if a (put c 'application (if site (customize app site location) app)) c)])
          (if site (put c 'stationStandard (row 'id (get site 'id) 'digest (get site 'digest))) c)))))

  ;; Loading the current catalog is only necessary during adoption and
  ;; publication. Restoring a canonical journal never resolves a library.
  (define packages
    (delay (map (lambda (lib)
                  (define id (car lib))
                  (define forms (checked-forms lib))
                  (define q (assq 'define-quality-rule forms))
                  (define root (or q (assq 'define-application forms)))
                  (define binding (list (if q 'quality-rule 'use-application) (cadr root)))
                  (define resolve (compile-business (cons* 'factory "catalog" 1 forms)))
                  (define control (resolve (list binding) (row 'sampling "sample")))
                  (row 'id id 'forms forms 'binding binding 'supersedes (predecessor lib)
                    'digest (fingerprint id (get control (if q 'qualityRule 'application)))))
                (remp protocol? (force catalog)))))
  (define (standard-catalog)
    (let copy ([x (force packages)])
      (cond [(pair? x) (cons (copy (car x)) (copy (cdr x)))]
            [(string? x) (string-copy x)] [else x])))
  ;; Only a server-declared, forward chain can change a deployed pin. Never
  ;; infer compatibility from a slash, a numeric suffix or a client claim.
  (define (standard-successor? old next)
    (and old next
         (let loop ([id (get next 'id)] [seen '()])
           (let ([pkg (find (lambda (p) (equal? id (get p 'id))) (force packages))])
             (and pkg (not (member id seen))
                  (or (pair? seen) (equal? (get pkg 'digest) (get next 'digest)))
                  (if (equal? id (get old 'id))
                      (and (pair? seen) (equal? (get pkg 'digest) (get old 'digest)))
                      (and (get pkg 'supersedes) (loop (get pkg 'supersedes) (cons id seen)))))))))
  (define (approved-standard? binding entry form)
    (define pin (find (lambda (p) (equal? (get binding 'id) (get p 'id))) (force packages)))
    (and pin (equal? (get binding 'digest) (get pin 'digest))
         (let* ([target (get pin 'binding)] [c (get entry 'control)]
                [k (if (eq? (car target) 'quality-rule) 'qualityRule 'application)])
           (and (assq k c) (equal? (get (get c k) 'id) (cadr target))))
         (for-all (lambda (expected)
                    (let ([actual (find (lambda (x) (and (eq? (car expected) (car x))
                                                          (equal? (cadr expected) (cadr x)))) (cdddr form))])
                      (and actual (equal? (entity expected) (entity actual))))) (get pin 'forms))))
)
