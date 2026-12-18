;; P20 孔径超差、返工与再检
(scenario
  (at 0 "order" (order "Q20" "FLANGE" 1 10 480000))
  (at 193000 "read" (for-run "Q20" "法兰终检" "reading" "HoleDiameter" 1 10026 "um" "CMM-1" "P08" 1 "CMM-20-1" "-"))
  (at 194000 "reject" (for-run "Q20" "法兰终检" "quality" "P08" "rework" "孔径超差，返回铣端面" "CMM-20-1"))
  (at 348000 "read2" (for-run "Q20" "法兰终检" "reading" "HoleDiameter" 1 10008 "um" "CMM-1" "P08" 0 "CMM-20-2" "-"))
  (at 349000 "correct" (for-run "Q20" "法兰终检" "reading" "HoleDiameter" 1 10006 "um" "CMM-1" "P08" 0 "CMM-20-3" "CMM-20-2"))
  (at 350000 "pass" (for-run "Q20" "法兰终检" "quality" "P08" "accept" "复测合格" "CMM-20-3")))
