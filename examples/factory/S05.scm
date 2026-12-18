;; S05 有设备但磨工缺勤
(scenario
  (at 0 "lab" (samples "FirstOD" 30000 "um" "ShaftOD" 30000 "um"))
  (at 0 "absent" (absent "P07"))
  (at 0 "absent-evening" (absent "P11"))
  (at 0 "absent-night" (absent "P12"))
  (at 0 "order" (order "ABSENT" "SHAFT" 1 10 86400000)))
