;; P19 启动超时、失联核实与续作
(scenario
  (at 0 "lab" (samples "HoleDiameter" 10004 "um"))
  (at 0 "no-ack" (silent "R19" "钻孔"))
  (at 0 "order" (order "R19" "FLANGE" 1 10 360000))
  (at 182000 "check" (for-run "R19" "钻孔" "verify" "running" "P09" "PLC-19-A"))
  (at 185000 "pause" (for-run "R19" "钻孔" "suspend"))
  (at 188000 "resume" (for-run "R19" "钻孔" "continue-work"))
  (at 190000 "lost" (for-run "R19" "钻孔" "lost"))
  (at 198000 "found" (for-run "R19" "钻孔" "verify" "running" "P09" "PLC-19-B")))
