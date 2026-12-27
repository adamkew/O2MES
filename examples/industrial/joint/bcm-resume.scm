(engineering-change "BCM-lab" 4 "ECN-05"
  (timing (member "PCBA-Service-R1" "ICT" 13000 inherit "针床验证已完成，恢复共同工时"))
  (select)
  (protect (product "B-Base") (product "B-Plus"))
  (expect "B-Service"))
