;; Candidate requirements for Base -> enhanced and the shared ICT timing.
(control-plan "车身控制器双面电子装联厂" "BCM-ECN-01" 1
  (retrial physical candidates program feeds checks)
  (at "PCBA-Base-R1" "PCBA-Base" "ICT" (cycle "ms" 12800 14000))
  (at "PCBA-Plus-R1" "PCBA-Plus" "ICT" (cycle "ms" 12800 14000))
  (at "PCBA-Service-R1" "PCBA-Service" "ICT" (cycle "ms" 12800 14000))
  (at "PCBA-Base-R1" "PCBA-Base" "单板赋码" (material "SMT-P" "板" 1))
  (at "PCBA-Base-R1" "PCBA-Base" "软件烧录"
    (pool "P烧录夹具" ("M38" "EQM38" "bcm-M38"))
    (program "FLASH-P" 1 (setting "供电" "mV" 4900 5100)))
  (at "PCBA-Base-R1" "PCBA-Base" "读回校验"
    (checks (standard "Plus软件构建号" "-" 1 "版" 42 42 "M27"))
    (inspection "all" 1 "fixed")))
