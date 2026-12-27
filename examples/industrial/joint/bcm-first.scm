(engineering-change "BCM-lab" 1 "ECN-01"
  (cycle "ICT" 14000 13000)
  (select ("PCBA-Base-R1" "普通出厂" "增强出厂"))
  (protect (profile "PCBA-Plus-R1") (profile "PCBA-Service-R1")
           (operation "PCBA-Service-R1" "软件烧录"))
  (expect "B-Base" "B-Plus" "B-Service"))
