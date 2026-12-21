(recipe-families "绝缘垫片试制间"
  (family "切片" 1
    (steps
      (op "冲切" "run" 0 4000 1 "-" 0 (require "冲床") (require "冲切岗") (require (arg "模具"))
        (control "接单" "-" "恢复") (feed (arg "片材") "-" "-")
        (program (arg "程序") 1 (setting "送料" "mm" 100 100)))
      (op "测宽" "test" 0 1000 1 "-" 0 (require "测宽仪") (require "专检")
        (inspection-plan "all" 1 "fixed") (control "直测" (arg "宽度") "恢复")))
    (variant "G1-R1" "G1" ("片材" "PET") ("模具" "窄模") ("程序" "CUT18") ("宽度" "窄宽"))
    (variant "G2-R1" "G2" ("片材" "PET") ("模具" "宽模") ("程序" "CUT23") ("宽度" "宽宽"))
    (variant "G3-R1" "G3" ("片材" "PEN") ("模具" "窄模") ("程序" "CUT18") ("宽度" "窄宽"))))
