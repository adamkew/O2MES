(scenario
  (at 0 "a" (order "A-01" "A" 3 1 90))
  (at 1 "b" (order "B-02" "B" 4 1 90))
  (at 2 "take" (adopt-wip "A-03" "A" "A1" 3 "交班-9" 2 "色差抽检" "交班清单" "记录-9" 1 90))
  (at 3 "sample" (step-choice "交班-9" "色差抽检" "按来料批抽检" "run" "该批首件" "抽样-9"))
  (at 6 "recover" (restart))
  (at 14 "skip" (step-choice "@B1" "色差抽检" "按来料批抽检" "skip" "同批已抽检" "抽样-10")))
