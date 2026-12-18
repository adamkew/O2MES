(library (mes factory spatial)
  (export check-layout! compile-lanes)
  (import (chezscheme) (mes factory data) (only (mes metamodel) read-one))
  (define catalog
    (call-with-input-file (path-build (caar (library-directories)) "assets/twins/catalog.scm")
      (lambda (p) (read-one p 'twin))))
  (define (check-twin! b)
    (let ([binding (assq 'twin (list-tail b 9))])
      (when binding
        (let ([profile (assoc (cadr binding) catalog)]
              [motion (assq 'motion (cddr binding))])
          (require! profile "未登记的三维设备模型" (cadr b) (cadr binding))
          (when motion
            (require! (assoc (cadr motion) (cdddr profile))
                      "设备模型不支持该机械动作" (cadr b) (cadr motion)))))))
  ;; Coordinates are factory-local millimetres. Work on doubled centres so
  ;; odd widths are exact. Touching at a boundary is allowed.
  (define (bounds b)
    (let* ([x (* 2 (caddr b))] [z (* 2 (cadddr b))]
           [swap? (odd? (list-ref b 7))]
           [w (list-ref b (if swap? 5 4))] [d (list-ref b (if swap? 4 5))])
      (list (- x w) (- z d) (+ x w) (+ z d))))
  ;; A lane may also borrow a vehicle from a shared pool. The model assumes rectilinear travel
  ;; between centres. No claim about clearance or machine internals.
  (define (compile-lanes layout pool)
    (define (location id)
      (let ([b (find (lambda (x) (equal? id (cadr x))) (rows 'footprint (cdddr layout)))])
        (require! b "通道端点缺少设备布局" id)
        b))
    (define (build x)
      (apply (lambda (id from to speed slots enabled . children)
               (let* ([a (location from)] [b (location to)]
                      [mm (+ (abs (- (caddr a) (caddr b))) (abs (- (cadddr a) (cadddr b))))])
                 (require! (positive? mm) "通道起终点不能相同" id)
                 (row 'id id 'from from 'to to 'pool (pool to) 'slots slots
                      'carrier (and (pair? children) (cadar children))
                      'distance mm 'ms (ceiling (/ (* 1000 mm) speed)) 'enabled (equal? enabled "on"))))
             (cdr x)))
    (if layout (map build (rows 'lane (cdddr layout))) '()))
  (define (check-layout! layout role kind)
    (when layout
      (let loop ([items (filter (lambda (x) (memq (car x) '(footprint rack))) (cdddr layout))]
                 [prior '()])
        (unless (null? items)
          (let* ([item (car items)] [id (cadr item)] [key (list (car item) id)]
                 [box (bounds item)])
            (require! (if (eq? (car item) 'footprint)
                          (equal? (role id) "machine") (equal? (kind id) "bin"))
                      "布局只能绑定设备或库位" id)
            (when (eq? (car item) 'footprint) (check-twin! item))
            (require! (not (assoc key prior)) "几何对象重复" id)
            (apply (lambda (left top right bottom)
                     (require! (and (<= 0 left right (* 2 (cadr layout)))
                                    (<= 0 top bottom (* 2 (caddr layout)))) "布局越界" id)
                     (for-each
                       (lambda (p)
                         (apply (lambda (l t r b)
                                  (require! (or (<= r left) (<= right l) (<= b top) (<= bottom t))
                                            "布局重叠" (cadar p) id))
                                (cdr p))) prior))
                   box)
            (loop (cdr items) (cons (cons key box) prior))))))))
