;; After bcm-first: register a second step and keep two same-value exceptions.
(engineering-change "BCM-lab" 2 "ECN-03"
  (timing (manage "软件烧录" 25000)
          (member "PCBA-Service-R1" "ICT" inherit 13000 "维修板沿用原针床验证时间")
          (member "PCBA-Plus-R1" "软件烧录" inherit 25000 "增强板保留原烧录窗口"))
  (select)
  (protect (product "B-Base") (product "B-Plus") (product "B-Service"))
  (expect))
