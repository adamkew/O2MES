(engineering-change "BCM-lab" 2 "ECN-02"
  (cycle "ICT" 13000 13000)
  (select ("PCBA-Base-R1" "增强出厂" "普通维修"))
  (protect (product "B-Plus") (product "B-Service") (operation "PCBA-Base-R1" "ICT"))
  (expect "B-Base"))
