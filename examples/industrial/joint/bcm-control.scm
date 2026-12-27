;; Independent engineering assumptions for the original Plus board and the
;; common test interval. Neither approvals nor measured production data.
(control-plan "车身控制器双面电子装联厂" "BCM-CP" 1
  (retrial physical candidates program feeds checks)
  (at "PCBA-Base-R1" "PCBA-Base" "ICT" (cycle "ms" 12800 14000))
  (at "PCBA-Plus-R1" "PCBA-Plus" "ICT" (cycle "ms" 12800 14000)
    (pool "针床仪" ("M24" "EQM24" "bcm-M24")))
  (at "PCBA-Service-R1" "PCBA-Service" "ICT" (cycle "ms" 12800 14000))
  (at "PCBA-Plus-R1" "PCBA-Plus" "单板赋码" (material "SMT-P" "板" 1))
  (at "PCBA-Plus-R1" "PCBA-Plus" "软件烧录"
    (pool "P烧录夹具" ("M38" "EQM38" "bcm-M38"))
    (program "FLASH-P" 1 (setting "供电" "mV" 4900 5100)))
  (at "PCBA-Plus-R1" "PCBA-Plus" "读回校验"
    (standard "Plus软件构建号" "-" 1 "版" 42 42 "M27")
    (inspection "all" 1 "fixed")))
