(library (mes shadow experiment)
  (export validate-variant)
  (import (chezscheme) (swish json) (mes projects) (mes workbench)
          (only (mes factory model) factory? compile-factory factory-datum require!))

  ;; Scope a change to one recipe, even if another recipe uses the same name.
  ;; Recompile the entire candidate so timing, contracts and eligibility are
  ;; checked exactly as they would be in Studio. No write or device port here.
  (define (variant base input)
    (define recipe (field input 'recipe))
    (define op (field input 'op))
    (define cycle (field input 'cycle))
    (define changed 0)
    (define (edit-step step)
      (if (and (eq? (car step) 'op) (equal? (cadr step) op))
          (begin (set! changed (+ changed 1))
                 (append (list-head step 4) (cons cycle (list-tail step 5))))
          step))
    (define (edit x)
      (if (and (pair? x) (eq? (car x) 'recipe) (equal? (cadr x) recipe))
          (append (list-head x 3) (map edit-step (cdddr x))) x))
    (require! (and (fixnum? cycle) (> cycle 0)) "节拍应为正整数毫秒")
    (let ([model (map edit (factory-datum base))])
      (require! (= changed 1) "找不到该工艺下的工序")
      (compile-factory model)))

  (define (validate-variant project active input)
    (define base (project-model (field active 'source)))
    (define kind (field input 'kind))
    (define scene (scenario-by-id (field project 'cases) (field input 'scene)))
    (require! (factory? base) "工艺参数推演需要完整工厂模型")
    (require! (and (eqv? (field input 'expected) (field active 'revision))
                   (equal? (field input 'digest) (field (field active 'manifest) 'digest))
                   (eqv? (field input 'generation) (field project 'generation)))
              "项目草稿或发布已改变，请重新载入工作台")
    (let* ([candidate (cond [(equal? kind "cycle") (variant base input)]
                            [(equal? kind "draft") (project-model (field project 'source))]
                            [else (error 'shadow "未知验证方案")])]
           [comparison (project-check candidate (field scene 'scenario) base)])
      (json:extend-object comparison [scene (field scene 'id)] [revision (field active 'revision)]
        [generation (field project 'generation)] [kind kind])))
)
