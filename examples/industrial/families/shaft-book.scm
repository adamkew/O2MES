;; Hand-authored local worksheet. One assembly method, five explicit bindings.
(recipe-families "两级平行轴斜齿减速机试制厂"
  (family "轴系分装" 1
    (steps
      (op (arg "首站") "run" 2000 55000 1 "-" 0
        (require "轴装台") (require "分装") (control "接单" "-" "复原")
        (identify "轴系码") (feed-list "装入件"))
      (op "轴承压装" "run" 2000 (default "压装节拍" 50000) 1 "-" 0
        (require "压装机") (require "压装") (require (arg "压套"))
        (control "接单" "-" "复原") (feed (arg "轴承") "支承" "-"))
      (op "定位复核" "inspect" 2000 40000 1 "-" 0
        (require "轴向表台") (require "质检")
        (inspection-plan "all" 1 "fixed" (check (arg "跳动")))
        (control "直派" (arg "轴向") "复原")))
    (variant "S1-R1" "S1" ("首站" "S1分装") ("压装节拍" inherit)
      ("装入件" ((feed "F1" "F1" "F1-R1") (feed "RING" "-" "-")))
      ("压套" "BR1压套") ("轴承" "BR1") ("轴向" "S1轴向偏差") ("跳动" "S1组合跳动"))
    (variant "S2-R1" "S2" ("首站" "S2分装") ("压装节拍" inherit)
      ("装入件" ((feed "F2" "F2" "F2-R1") (feed "G1" "G1" "G1-R1") (feed "K1" "-" "-")))
      ("压套" "BR2压套") ("轴承" "BR2") ("轴向" "S2轴向偏差") ("跳动" "S2组合跳动"))
    (variant "S3-R1" "S3" ("首站" "S3分装") ("压装节拍" inherit)
      ("装入件" ((feed "S0" "S0" "S0-R1") (feed "G2" "G2" "G2-R1") (feed "K2" "-" "-")))
      ("压套" "BR3压套") ("轴承" "BR3") ("轴向" "S3轴向偏差") ("跳动" "S3组合跳动"))
    (variant "S3R-R1" "S3R" ("首站" "S3R分装") ("压装节拍" inherit)
      ("装入件" ((feed "S0" "S0" "S0-R1") (feed "G3" "G3" "G3-R1") (feed "K2" "-" "-")))
      ("压套" "BR3压套") ("轴承" "BR3") ("轴向" "S3R轴向偏差") ("跳动" "S3R组合跳动"))
    (variant "S2R-R1" "S2R" ("首站" "S2R分装") ("压装节拍" inherit)
      ("装入件" ((feed "F3" "F3" "F3-R1") (feed "G1" "G1" "G1-R1") (feed "K1" "-" "-")))
      ("压套" "BR2压套") ("轴承" "BR2") ("轴向" "S2R轴向偏差") ("跳动" "S2R组合跳动"))))
