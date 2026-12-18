;; E04 AOI 发现缺陷，报废一块主控板并补产
(scenario
  (at 0 "lab" (samples "PasteHeight" 110 "um" "Defects" 0 "count" "Rail" 3300 "mV" "Output" 5000 "mV"))
  (at 0 "defect" (feedback "PCBA" "AOI" "scrap" 1 2))
  (at 0 "order" (order "SCRAP" "CTRL-1" 1 10 600000)))
