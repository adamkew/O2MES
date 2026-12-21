(product-family "绝缘垫片试制间" "垫片" 1
  (targets ("G1-R1" "G1") ("G2-R1" "G2") ("G3-R1" "G3"))
  (bom (need (arg "原片") 1))
  (steps
    (op "冲切" "run" 0 4000 1 "-" 0 (require "冲床") (require "冲切岗") (require (arg "夹具"))
      (control "接单" "-" "恢复") (feed (arg "原片") "-" "-")
      (program (arg "程序") 1 (setting "送料" "mm" 100 100)))
    (op "测宽" "test" 0 1000 1 "-" 0 (require "测宽仪") (require "专检")
      (inspection-plan "all" 1 "fixed") (control "直测" (arg "主检") "恢复")))
  (axes
    ("材质" ("普通" ("原片" "PET")) ("耐热" ("原片" "PEN")))
    ("规格" ("窄" ("夹具" "窄模") ("程序" "CUT18") ("主检" "窄宽"))
            ("宽" ("夹具" "宽模") ("程序" "CUT23") ("主检" "宽宽"))))
  (profiles
    ("普通窄" ("材质" "普通") ("规格" "窄")) ("普通宽" ("材质" "普通") ("规格" "宽"))
    ("耐热窄" ("材质" "耐热") ("规格" "窄")) ("耐热宽" ("材质" "耐热") ("规格" "宽")))
  (tests ("测宽" "主检" (standard "窄宽" "-" 1 "um" 17950 18050 "V7")
                          (standard "宽宽" "-" 1 "um" 22950 23050 "V7"))))
