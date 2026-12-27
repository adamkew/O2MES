;; Synthetic assumptions consistent with the separate bearing engineering study.
(sources "Bearing-lab" "Seal-options-01"
  (cycle "保持架铆合" "Riveting-study-01" 9000)
  (profiles
    ("普通密封" ("钢球" "BALL") ("游隙规范" "A-S游隙") ("封装件" "SEAL") ("压头" "SEAL压头"))
    ("普通防尘" ("钢球" "BALL") ("游隙规范" "A-Z游隙") ("封装件" "SHIELD") ("压头" "SHIELD压头"))
    ("大隙密封" ("钢球" "BALL-L") ("游隙规范" "A-L游隙") ("封装件" "SEAL") ("压头" "SEAL压头"))
    ("大隙防尘" ("钢球" "BALL-L") ("游隙规范" "A-L游隙") ("封装件" "SHIELD") ("压头" "SHIELD压头")))
  (members ("A-S-R1" "A-S" inherit) ("A-Z-R1" "A-Z" inherit) ("A-L-R2" "A-L" inherit)))
