;; E12 缺少功能测试实测值，持续待检且不得入库
(scenario
  (at 0 "lab" (samples "PasteHeight" 110 "um" "Defects" 0 "count" "Rail" 3300 "mV"))
  (at 0 "order" (order "HOLD" "CTRL-1" 1 10 600000))
  (at 160000 "restart" (restart)))
