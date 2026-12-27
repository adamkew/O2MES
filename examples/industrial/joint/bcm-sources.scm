;; Independent engineering expectations for a software trial, not plant approval.
(sources "BCM-lab" "Board-options-01"
  (cycle "ICT" "Time-study-01" 14000)
  (profiles
    ("普通出厂" ("贴装板" "SMT-N") ("夹具" "N烧录夹具") ("程序" "FLASH-N") ("构建号规范" "Base软件构建号"))
    ("普通维修" ("贴装板" "SMT-N") ("夹具" "N烧录夹具") ("程序" "FLASH-N") ("构建号规范" "Service软件构建号"))
    ("增强出厂" ("贴装板" "SMT-P") ("夹具" "P烧录夹具") ("程序" "FLASH-P") ("构建号规范" "Plus软件构建号")))
  (members ("PCBA-Base-R1" "PCBA-Base" inherit)
           ("PCBA-Plus-R1" "PCBA-Plus" inherit)
           ("PCBA-Service-R1" "PCBA-Service" inherit)))
