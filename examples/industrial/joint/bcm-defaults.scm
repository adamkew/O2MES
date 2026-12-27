(engineering-change "BCM-lab" 3 "ECN-04"
  (timing (default "ICT" 13000 12800)
          (default "软件烧录" 25000 24000))
  (select ("PCBA-Base-R1" "增强出厂" "普通维修"))
  (protect (operation "PCBA-Service-R1" "ICT") (operation "PCBA-Plus-R1" "软件烧录")
           (policy "PCBA-Service-R1" "ICT") (policy "PCBA-Plus-R1" "软件烧录"))
  (expect "B-Base" "B-Plus" "B-Service"))
