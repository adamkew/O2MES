;; Synthetic input for the reviewer only, never a source of drawing limits.
(trial-suite "Q7-02-input" 1
  (case "narrow-to-wide" "G1" "J1" 1
    (scenario
      (at 0 "measure" (samples "窄宽" 18020 "um" "宽宽" 22970 "um"))
      (at 1 "supply" (receive "LOT1" "PEN" 1))
      (at 2 "demand" (order "J1" "G1" 1 1 30000))
      (at 10 "prove" (for-run "J1" "冲切" "prove-program" "C7" "CUT23" 1 "PROOF1" "送料" 100 "mm"))
      (at 11 "start" (for-run "J1" "冲切" "begin-work"))
      (at 3000 "power" (restart)))))
