;; Synthetic Q7-02 engineering requirements. Reviewer material only.
(control-plan "绝缘垫片试制间" "Q7-02" 1
  (retrial candidates program feeds checks)
  (at "G1-R1" "G1" "冲切"
    (pool "宽模" ("FB" "宽夹具" "SN-FB"))
    (material "PEN" "片" 1)
    (program "CUT23" 1 (setting "送料" "mm" 100 100)))
  (at "G1-R1" "G1" "测宽"
    (checks (standard "宽宽" "-" 1 "um" 22950 23050 "V7"))
    (inspection "all" 1 "fixed")))
