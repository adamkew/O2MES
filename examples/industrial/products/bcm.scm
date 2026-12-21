;; Local engineering assumptions, not production firmware approval.
(product-family "车身控制器双面电子装联厂" "装调板" 1
  (targets ("PCBA-Base-R1" "PCBA-Base") ("PCBA-Plus-R1" "PCBA-Plus") ("PCBA-Service-R1" "PCBA-Service"))
  (bom (need (arg "贴装板") 1) (need "COAT" 350))
  (steps
    (op "单板赋码" "run" 2000 6000 1 "-" 0
      (require "刻码机") (require "分板") (control "接单" "-" "复原")
      (identify "板码") (feed (arg "贴装板") "-" "-"))
    (op "ICT" "test" 2000 14000 1 "-" 0
      (require "针床仪") (require "质检") (inspection-plan "all" 1 "fixed")
      (control "直派" "电源对地" "复原"))
    (op "软件烧录" "run" 2000 25000 1 "-" 0
      (require "编程器") (require "编程") (require (arg "夹具")) (control "接单" "-" "复原")
      (program (arg "程序") 1 (setting "供电" "mV" 4900 5100)))
    (op "读回校验" "test" 2000 4000 1 "软件烧录" 1
      (require "版本读回器") (require "质检") (inspection-plan "all" 1 "fixed")
      (control "直派" (arg "构建号规范") "复原"))
    (op "板级功能" "test" 2000 22000 1 "软件烧录" 1
      (require "负载模拟器") (require "质检") (inspection-plan "all" 1 "fixed" (check "静态电流"))
      (control "直派" "通道响应" "复原"))
    (op "遮蔽选择涂覆" "run" 2000 14000 1 "-" 0
      (require "涂覆机") (require "涂覆") (control "接单" "-" "复原") (feed "COAT" "-" "-"))
    (op "热风固化" "heat" 2000 360000 4 "-" 0
      (require "固化炉") (require "涂覆") (control "直派" "-" "复原"))
    (op "去遮蔽验膜" "inspect" 2000 8000 1 "-" 0
      (require "涂层检测台") (require "质检") (inspection-plan "all" 1 "fixed" (check "禁涂区污染"))
      (control "直派" "干膜厚度" "复原")))
  (axes
    ("板型" ("普通" ("贴装板" "SMT-N") ("夹具" "N烧录夹具") ("程序" "FLASH-N"))
            ("增强" ("贴装板" "SMT-P") ("夹具" "P烧录夹具") ("程序" "FLASH-P")))
    ("固件" ("出厂" ("构建号规范" "Base软件构建号")) ("维修" ("构建号规范" "Service软件构建号"))
            ("加强" ("构建号规范" "Plus软件构建号"))))
  (profiles
    ("普通出厂" ("板型" "普通") ("固件" "出厂"))
    ("普通维修" ("板型" "普通") ("固件" "维修"))
    ("增强出厂" ("板型" "增强") ("固件" "加强")))
  (tests ("读回校验" "构建号规范"
    (standard "Base软件构建号" "-" 1 "版" 31 31 "M27")
    (standard "Plus软件构建号" "-" 1 "版" 42 42 "M27")
    (standard "Service软件构建号" "-" 1 "版" 35 35 "M27"))))
