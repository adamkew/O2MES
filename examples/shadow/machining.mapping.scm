(mapping "machining"
  (rule "transport_loaded" "trace") (rule "transport_unloaded" "trace")
  (rule "poured" "piece") (rule "shakeout" "piece") (rule "cleaned" "piece")
  (rule "delivered" "piece") (rule "machining_start" "piece") (rule "machined" "piece")
  (rule "deburred" "piece") (rule "inspected" "piece") (rule "stored" "piece")
  (rule "processed" "piece") (rule "shipped" "piece") (rule "to_raw_store" "piece")
  (rule "scrap" "piece") (rule "rework" "piece"))
