;; 同一组原生事务，关闭对应虚拟回执。
(scenario
 (at 1
     "P1-1"
     (open-calibration "CAL" "GAUGE-CAL" "E2" "CAL-OPEN"))
 (at 2
     "P1-2"
     (record-calibration "CAL" "CAL-OPEN" "P1" 10000 10000 "um"
       "REF-CERT" 90000000 "E2" "CAL-MEAS"))
 (at 3
     "P1-3"
     (review-calibration "CAL" "CAL-MEAS" "approve" "E3" "CAL-OK"
       "校准数据合格"))
 (at 4
     "P1-4"
     (receive-material "RAW-A" "RAW" 4 0 "SUP" "SUP-RAW" "E4"
       "IN-RAW"))
 (at 5
     "P1-5"
     (inspect-material "RAW-A" 1 "直径" 10020 "um" "G1" "E2"
       "IQC-D"))
 (at 6
     "P1-6"
     (inspect-material "RAW-A" 1 "外观" 1 "项" "-" "E2" "IQC-V"))
 (at 7
     "P1-7"
     (release-material "RAW-A" "IQC-V" "release" "E3" "REL-RAW"
       "抽样合格"))
 (at 8
     "P1-8"
     (receive-material "OIL-A" "OIL" 30 0 "SUP" "SUP-OIL" "E4"
       "IN-OIL"))
 (at 9
     "P1-9"
     (inspect-material "OIL-A" 1 "粘度" 25 "cSt" "-" "E2" "IQC-O"))
 (at 10
     "P1-10"
     (release-material "OIL-A" "IQC-O" "release" "E3" "REL-OIL"
       "抽样合格"))
 (at 11
     "P1-11"
     (receive-material "OIL-Q" "OIL" 3 0 "SUP" "Q" "E4" "Q-IN"))
 (at 12
     "P1-12"
     (open-quality "Q" "incoming" "OIL-Q" "供应商制程偏差" "E2"
       "Q-OPEN"))
 (at 13
     "P1-13"
     (investigate-quality "Q" "Q-OPEN" "供应商混配参数未受控" "release"
       "E2" "Q-INV"))
 (at 14
     "P1-14"
     (review-quality "Q" "Q-INV" "approve" "E3" "Q-APP"
       "本批复检并立项"))
 (at 15
     "P1-15"
     (inspect-material "OIL-Q" 1 "粘度" 25 "cSt" "-" "E2" "IQC-Q"))
 (at 16
     "P1-16"
     (release-material "OIL-Q" "IQC-Q" "release" "E3" "REL-Q"
       "合格"))
 (at 17
     "P1-17"
     (verify-quality "Q" "Q-APP" "REL-Q" "E3" "Q-CLOSED"
       "逐项核对放行"))
 (at 18
     "P1-18"
     (open-capa "CA" "Q" "COATING" 10000 20 1 "E2" "CA-OPEN"))
 (at 20
     "P1-20"
     (plan-capa-task "CA" "CA-OPEN" "COR" "correction" "E2" 9000
       "纠正混配设定" "E2" "CA-T1"))
 (at 21
     "P1-21"
     (plan-capa-task "CA" "CA-T1" "PRE" "prevention" "E1" 9000
       "增加参数受控检查" "E2" "CA-T2"))
 (at 23
     "P1-23"
     (review-capa "CA" "CA-T2" "approve" "E3" "CA-APP"
       "措施与验证方法适合"))
 (at 24
     "P1-24"
     (complete-capa-task "CA" "CA-APP" "COR" "E2"
       "SUP-COR-EVIDENCE" "CA-COR"))
 (at 26
     "P1-26"
     (complete-capa-task "CA" "CA-COR" "PRE" "E1"
       "CHECKLIST-REV2" "CA-PRE"))
 (at 28
     "P1-28"
     (schedule-job "ERP" "J" "BUSH" "件" 1 10 0 100000 "A"))
 (at 29 "P1-29" (authorize-job "J" "E3" "J-ADMIT"))
 (at 30 "P1-30" (release-job "J"))
 (at 31 "P1-31" (prepare-kit "@B1" "加工" "E4" "M-P"))
 (at 32 "manual-0" (silent "J" "加工"))
 (at 32
     "P1-32"
     (deliver-input "@B1" "加工" "E4" "M-D" "M-P" "RAW-A" 1 "加工线"))
 (at 33 "P1-33" (ack 38))
 (at 35 "P1-35" (bind-unit 38 "U1" "OP" "M-ID"))
 (at 36
     "P1-36"
     (prove-program 38 "C1" "CUT" 1 "M-PG" "speed" 100 "pct"))
 (at 37
     "P1-37"
     (scan-material 38 "@B1" "RAW-A" 1 "OP" "M-SCAN"))
 (at 39
     "P1-39"
     (ack-instruction 38 "TURN-WI" 1 "CLEAN" "OP" "M-PRE"))
 (at 40 "manual-1" (silent "J" "加工"))
 (at 40 "P1-40" (begin-work 38))
 (at 42
     "P1-42"
     (ack-instruction 38 "TURN-WI" 1 "VISUAL" "OP" "M-POST"))
 (at 43 "P1-43" (finish-work 38))
 (at 44 "P1-44" (prepare-kit "@B1" "涂覆" "E4" "C-P"))
 (at 45 "manual-2" (silent "J" "涂覆"))
 (at 45
     "P1-45"
     (deliver-input "@B1" "涂覆" "E4" "C-D" "C-P" "OIL-A" 3 "加工线"))
 (at 46 "P1-46" (ack 56)) (at 47 "manual-3" (silent "J" "涂覆"))
 (at 47 "P1-47" (begin-work 56))
 (at 48
     "P1-48"
     (consume-input 56 "@B1" "OIL-A" 3 "OP" "C-USE"))
 (at 49 "manual-4" (silent "J" "终检"))
 (at 49 "P1-49" (finish-work 56))
 (at 50 "P1-50" (finish-work 65))
 (at 51
     "P1-51"
     (reading 65 "涂层" 1 100 "um" "G1" "QA" 0 "PASS" "-" 1))
 (at 52 "P1-52" (quality 65 "QA" "accept" "稳定合格" "PASS"))
 (at 53 "P1-53" (receive-output "@B1" 1 "成品" "E4" "WH" "U1"))
 (at 54 "P1-54" (reconcile-job "J" "E3" "CLOSE" "账实一致"))
 (at 1001
     "P1-1001"
     (verify-capa "CA" "CA-PRE" "effective" "E3" "CA-CLOSE"
       "观察期与真实工序实测均满足")))
