;; Independent drawing assumptions for this trial, not interchangeable field parts.
(product-family "精密深沟球轴承试制厂" "合套" 1
  (targets ("A-S-R1" "A-S") ("A-Z-R1" "A-Z") ("A-L-R2" "A-L"))
  (bom (need "I" 1) (need "O" 1) (need (arg "钢球") 9) (need "CAGE" 1)
       (need (arg "封装件") 2) (need "GREASE" 1800) (need "BOX" 1) (need "TAG" 1))
  (steps
    (op "合套装球" "run" 2000 18000 1 "-" 0
      (require "合套机") (require "合套") (require "分球夹具") (control "接单" "-" "复原")
      (identify "合套码") (feed "I" "内环" "I-R1") (feed "O" "外环" "O-R1") (feed (arg "钢球") "-" "-"))
    (op "保持架铆合" "run" 2000 9000 1 "-" 0
      (require "铆合机") (require "合套") (control "接单" "-" "复原") (feed "CAGE" "-" "-"))
    (op "成套清洗干燥" "run" 2000 17000 1 "-" 0
      (require "净洗机") (require "清洗") (control "直派" "-" "复原"))
    (op "径向游隙" "inspect" 2000 12000 1 "-" 0
      (require "游隙仪") (require "质检") (inspection-plan "all" 1 "fixed")
      (control "直派" (arg "游隙规范") "复原"))
    (op "注脂" "run" 2000 6000 1 "-" 0
      (require "定量注脂机") (require "密封") (control "接单" "-" "复原") (feed "GREASE" "-" "-"))
    (op "双侧封装" "run" 2000 8000 1 "-" 0
      (require "压盖机") (require "密封") (require (arg "压头"))
      (control "接单" "-" "复原") (feed (arg "封装件") "-" "-"))
    (op "旋转阻力" "inspect" 2000 12000 1 "-" 0
      (require "旋转台") (require "质检") (inspection-plan "all" 1 "fixed") (control "直派" "起动转矩" "复原"))
    (op "振动检测" "test" 2000 17000 1 "-" 0
      (require "振动台") (require "质检") (inspection-plan "all" 1 "fixed") (control "直派" "中频振速" "复原"))
    (op "装盒贴标" "run" 2000 8000 1 "-" 0
      (require "装盒台") (require "包装") (control "接单" "-" "复原") (feed "BOX" "-" "-") (feed "TAG" "-" "-"))
    (op "封箱前复核" "inspect" 2000 5000 1 "-" 0
      (require "标签视觉台") (require "质检") (inspection-plan "all" 1 "fixed") (control "直派" "标签可读" "复原"))
    (op "封箱" "pack" 2000 6000 1 "-" 0
      (require "封箱台") (require "包装") (control "直派" "-" "复原")))
  (axes
    ("游隙组" ("普通S" ("钢球" "BALL") ("游隙规范" "A-S游隙"))
               ("普通Z" ("钢球" "BALL") ("游隙规范" "A-Z游隙"))
               ("大隙" ("钢球" "BALL-L") ("游隙规范" "A-L游隙")))
    ("封装" ("密封" ("封装件" "SEAL") ("压头" "SEAL压头"))
            ("防尘" ("封装件" "SHIELD") ("压头" "SHIELD压头"))))
  (profiles
    ("普通密封" ("游隙组" "普通S") ("封装" "密封"))
    ("普通防尘" ("游隙组" "普通Z") ("封装" "防尘"))
    ("大隙密封" ("游隙组" "大隙") ("封装" "密封"))
    ("大隙防尘" ("游隙组" "大隙") ("封装" "防尘")))
  (tests ("径向游隙" "游隙规范"
    (standard "A-S游隙" "-" 1 "um" 12 20 "M37")
    (standard "A-Z游隙" "-" 1 "um" 12 20 "M37")
    (standard "A-L游隙" "-" 1 "um" 21 29 "M37"))))
