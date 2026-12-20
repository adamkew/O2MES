;; 里达教学仿真，非厂方工程数据。检后整车是工艺交接，不是实收或审批。
(factory-units
(unit-definition "总装与灯光检验" 1
  (unit-stage "合装" "run" "confirmed" "-" 0)
  (unit-stage "调灯" "run" "direct" "-" 0)
  (unit-stage "终检" "inspect" "direct" "调灯" 1
    (unit-check "光束偏移" "-" 1 "mm" 0 10 "fixed" "yes"))
  (unit-input "动力包" "buy" "套" (unit-dose "合装" 1 "manual"))
  (unit-input "配套件" "buy" "套" (unit-dose "合装" 1 "manual"))
  (unit-output "检后整车" "finish" "辆"))
(unit-instance "总装单元-A" "总装与灯光检验" 1 "总装车间" 1
  (unit-asset "合装" "GA-01" "装配岗") (unit-asset "调灯" "ADJ-01" "调整岗")
  (unit-asset "终检" "EOL-01" "质检岗"))
(invoke-unit "整车总装段" "总装单元-A" "EV-R1"
  (unit-link "合装" "整车合装") (unit-link "调灯" "前照灯调整") (unit-link "终检" "下线终检")
  (unit-material "动力包" "PACK") (unit-material "配套件" "KIT")))
