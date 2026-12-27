;; Independent, synthetic G2 return inspection baseline.
(control-plan "两级平行轴斜齿减速机试制厂" "G2-CP" 1
  (retrial checks standards)
  (at "G2-R1" "G2" "G2回厂检验"
    (inspection "all" 1 "fixed")
    (checks (standard "G2表面硬度" "-" 1 "HRCx10" 580 630 "M10")
            (standard "G2报告层深" "-" 1 "um" 800 1200 "M10")
            (standard "G2热后变形" "-" 1 "um" 0 95 "M10"))))
