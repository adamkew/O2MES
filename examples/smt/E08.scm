;; E08 贴片机故障，核实停机、审批转机与维修验收
(scenario
  (at 0 "lab" (samples "PasteHeight" 110 "um" "Defects" 0 "count" "Rail" 3300 "mV" "Output" 5000 "mV"))
  (at 0 "order" (order "MRO" "CTRL-1" 1 10 170000))
  (at 14000 "fault" (fault "PNP-1"))
  (at 15000 "verify" (for-run "MRO" "贴片" "verify" "failed" "LEAD-1" "PNP-STOP"))
  (at 16000 "move" (for-run "MRO" "贴片" "approve-recovery" "transfer" "PNP-2" "LEAD-1" "MOVE-1"))
  (at 17000 "ticket" (open-repair "R1" "PM-PNP" 300000 "吸嘴故障"))
  (at 18000 "inspect" (start-repair "R1" "P08"))
  (at 60000 "repair" (finish-repair "R1" "P08" "更换吸嘴"))
  (at 62000 "accept" (verify-repair "R1" "P06" "pass" "试机通过")))
