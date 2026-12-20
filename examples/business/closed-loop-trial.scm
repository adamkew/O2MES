;; 从来料到入库对账，保留操作实录并关闭对应的虚拟回执。
(scenario
 (at 1
     "P0-1"
     (receive-material "RAW-A" "RAW" 2 0 "SUP" "SUP-RAW" "E4"
       "IN-RAW"))
 (at 2
     "P0-2"
     (inspect-material "RAW-A" 1 "直径" 10020 "um" "G1" "E2"
       "IQC-D"))
 (at 3
     "P0-3"
     (inspect-material "RAW-A" 1 "外观" 1 "项" "-" "E2" "IQC-V"))
 (at 4
     "P0-4"
     (release-material "RAW-A" "IQC-V" "release" "E3" "REL-RAW"
       "抽样合格"))
 (at 5
     "P0-5"
     (receive-material "OIL-A" "OIL" 12 0 "SUP" "SUP-OIL" "E4"
       "IN-OIL"))
 (at 6
     "P0-6"
     (inspect-material "OIL-A" 1 "粘度" 25 "cSt" "-" "E2" "IQC-O"))
 (at 7
     "P0-7"
     (release-material "OIL-A" "IQC-O" "release" "E3" "REL-OIL"
       "抽样合格"))
 (at 8
     "P0-8"
     (schedule-job "ERP" "J" "BUSH" "件" 2 10 0 100000 "A"))
 (at 9 "P0-9" (authorize-job "J" "E3" "ADMIT"))
 (at 10 "P0-10" (release-job "J"))
 (at 11 "P0-11" (prepare-kit "@B1" "加工" "E4" "M1-P"))

 (at 12 "manual-12-0" (silent "J" "加工"))
 (at 12
     "P0-12"
     (deliver-input "@B1" "加工" "E4" "M1-D" "M1-P" "RAW-A" 1
       "加工线"))
 (at 13 "P0-13" (ack 24))
 (at 15 "P0-15" (bind-unit 24 "UNIT-1" "OP" "M1-ID"))
 (at 17
     "P0-17"
     (prove-program 24 "C1" "CUT" 1 "M1-PG" "speed" 100 "pct"))
 (at 18
     "P0-18"
     (scan-material 24 "@B1" "RAW-A" 1 "OP" "M1-SCAN"))

 (at 19 "manual-19-0" (silent "J" "加工"))
 (at 19 "P0-19" (begin-work 24))
 (at 20 "P0-20" (finish-work 24))
 (at 21 "P0-21" (prepare-kit "@B1" "涂覆" "E4" "C1-P"))

 (at 22 "manual-22-0" (silent "J" "涂覆"))
 (at 22
     "P0-22"
     (deliver-input "@B1" "涂覆" "E4" "C1-D" "C1-P" "OIL-A" 3
       "加工线"))
 (at 23 "P0-23" (ack 39))
 (at 24 "manual-24-0" (silent "J" "涂覆"))
 (at 24 "P0-24" (begin-work 39))
 (at 25
     "P0-25"
     (consume-input 39 "@B1" "OIL-A" 3 "OP" "C1-USE"))

 (at 26 "manual-26-0" (silent "J" "终检"))
 (at 26 "P0-26" (finish-work 39))
 (at 27 "P0-27" (finish-work 47))
 (at 28
     "P0-28"
     (reading 47 "涂层" 1 80 "um" "G1" "QA" 1 "Q-FAIL" "-" 1))
 (at 29 "P0-29" (quality 47 "QA" "rework" "逐件实测" "Q-FAIL"))
 (at 32
     "P0-32"
     (authorize-rework "@B1" "OIL-A" 1 "E3" "RW1" "补涂"))

 (at 35 "manual-35-0" (silent "J" "涂覆"))
 (at 35 "P0-35" (deliver-rework "RW1" 1 "E4" "RW-D" "RW1"))
 (at 36 "P0-36" (ack 60))
 (at 37 "manual-37-0" (silent "J" "涂覆"))
 (at 37 "P0-37" (begin-work 60))
 (at 39
     "REWORK-ONCE"
     (consume-rework "RW1" 60 1 "OP" "RW-USE"))

 (at 42 "manual-42-0" (silent "J" "终检"))
 (at 42 "P0-42" (finish-work 60))
 (at 43 "P0-43" (finish-work 67))
 (at 44
     "P0-44"
     (reading 67 "涂层" 1 100 "um" "G1" "QA" 0 "Q-PASS" "-" 1))
 (at 45 "P0-45" (quality 67 "QA" "accept" "逐件实测" "Q-PASS"))
 (at 48
     "P0-48"
     (receive-output "@B1" 1 "成品" "E4" "WH-1" "UNIT-1"))
 (at 52 "P0-52" (prepare-kit "@B2" "加工" "E4" "M2-P"))

 (at 53 "manual-53-0" (silent "J" "加工"))
 (at 53
     "P0-53"
     (deliver-input "@B2" "加工" "E4" "M2-D" "M2-P" "RAW-A" 1
       "加工线"))
 (at 54 "P0-54" (ack 82))
 (at 56 "P0-56" (bind-unit 82 "UNIT-2" "OP" "M2-ID"))
 (at 58
     "P0-58"
     (prove-program 82 "C1" "CUT" 1 "M2-PG" "speed" 100 "pct"))
 (at 59
     "P0-59"
     (scan-material 82 "@B2" "RAW-A" 1 "OP" "M2-SCAN"))

 (at 60 "manual-60-0" (silent "J" "加工"))
 (at 60 "P0-60" (begin-work 82))
 (at 61 "P0-61" (finish-work 82))
 (at 62 "P0-62" (prepare-kit "@B2" "涂覆" "E4" "C2-P"))

 (at 63 "manual-63-0" (silent "J" "涂覆"))
 (at 63
     "P0-63"
     (deliver-input "@B2" "涂覆" "E4" "C2-D" "C2-P" "OIL-A" 3
       "加工线"))
 (at 64 "P0-64" (ack 97))
 (at 65 "manual-65-0" (silent "J" "涂覆"))
 (at 65 "P0-65" (begin-work 97))
 (at 66
     "P0-66"
     (consume-input 97 "@B2" "OIL-A" 3 "OP" "C2-USE"))

 (at 67 "manual-67-0" (silent "J" "终检"))
 (at 67 "P0-67" (finish-work 97))
 (at 68 "P0-68" (finish-work 105))
 (at 69
     "P0-69"
     (reading 105 "涂层" 1 100 "um" "G1" "QA" 0 "Q2" "-" 1))
 (at 70 "P0-70" (quality 105 "QA" "accept" "逐件实测" "Q2"))
 (at 71
     "P0-71"
     (receive-output "@B2" 1 "成品" "E4" "WH-2" "UNIT-2"))
 (at 72 "P0-72" (reconcile-job "J" "E3" "CLOSE" "逐批账实核清")))
