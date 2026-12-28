;; A declaration supplies ordered capabilities and captions, not a signature,
;; state machine, literal evidence or arbitrary native edits. Lower to the
;; existing additive trial protocol; the Factory compiler remains authoritative.
(library (mes engineering-behavior)
  (export compose-behavior)
  (import (chezscheme) (swish json) (only (mes projects) field)
          (only (mes factory model) get require!) (only (mes factory business) capability-signatures)
          (only (mes factory standard-work) trial-action) (only (mes engineering-policy) exact-keys!))
  (define (compose-behavior project site request)
    (define signatures (capability-signatures))
    (define path (field site 'path))
    (define branches (field request 'branches))
    (define (edge branch)
      (define keys '(id event label instruction steps))
      (define (uses key) (map (lambda (id) (json:make-object [rule id])) (json:ref branch key '())))
      (define (step x i)
        (exact-keys! x '(command captions) '(command captions))
        (let* ([name (field x 'command)] [sig (find (lambda (s) (equal? name (get s 'command))) signatures)]
               [labels (field x 'captions)])
          (require! (and sig (list? labels) (= (length labels) (length (get sig 'types))))
                    "未知内核能力或工位输入数量不符" name)
          (let ([inputs (map (lambda (type label j)
                           (json:make-object [id (format "p~a_~a" (+ 1 i) (+ 1 j))] [type type] [label label]))
                         (get sig 'types) labels (iota (length labels)))])
            (list sig inputs (json:make-object [command name] [arguments (map (lambda (p)
              (json:make-object [source "input"] [value (field p 'id)])) inputs)])))))
      (exact-keys! branch (append keys '(requirements guards guard)) keys)
      (let ([steps (field branch 'steps)] [id (field branch 'id)])
        (require! (and (list? steps) (<= 1 (length steps) 16)) "原子事务须有 1 到 16 个步骤")
        (let* ([xs (map step steps (iota (length steps)))]
               [action (json:make-object [id id] [revision 1] [inputs (apply append (map cadr xs))]
                         [requirements (uses 'requirements)] [transactions (list (json:make-object [effects (map caddr xs)]))]
                         [outputs (list (json:make-object [name (field branch 'event)]))])]
               [transition (json:make-object [action id] [label (field branch 'label)] [instruction (field branch 'instruction)]
                         [from (get (caar xs) 'from)] [to (get (caar (reverse xs)) 'to)] [guards (uses 'guards)])])
          (json:make-object [action action] [transition transition] [guard (json:ref branch 'guard #f)]))))
    (require! (and (field site 'ir) (list? branches) (<= 1 (length branches) 16)) "请指定工序与 1 到 16 个动作分支")
    (trial-action project (json:make-object [recipe (cadar path)] [step (cadadr path)]
      [expected (field request 'expected)] [application (field request 'application)] [role (field request 'role)]
      [changes (map edge branches)] [scenario (field request 'scenario)]))))
