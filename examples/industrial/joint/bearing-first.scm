(engineering-change "Bearing-lab" 1 "ECN-A1"
  (cycle "保持架铆合" 9000 8500)
  (select ("A-S-R1" "普通密封" "大隙防尘"))
  (protect (profile "A-Z-R1") (profile "A-L-R2") (operation "A-S-R1" "注脂"))
  (expect "A-S" "A-Z" "A-L"))
