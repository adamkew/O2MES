;; E09 贴片启动超时与通信中断，重启后核实续作
(scenario
  (at 0 "lab" (samples "PasteHeight" 110 "um" "Defects" 0 "count" "Rail" 3300 "mV" "Output" 5000 "mV"))
  (at 0 "offline" (silent "ACK" "贴片"))
  (at 0 "order" (order "ACK" "CTRL-1" 1 10 600000))
  (at 16000 "check" (for-run "ACK" "贴片" "verify" "running" "LEAD-1" "PNP-ACK"))
  (at 18000 "lost" (for-run "ACK" "贴片" "lost"))
  (at 19000 "restart" (restart))
  (at 22000 "recover" (for-run "ACK" "贴片" "verify" "running" "LEAD-1" "PNP-FOUND")))
