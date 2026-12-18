(metamodel mapping 1
  (entity mapping "事件映射"
    (field source "数据源" id)
    (contains rules rule 1 *))
  (entity rule "事实映射"
    (field id "源事件" id)
    (field fact "观测事实" (ref "admit" "start" "finish" "exit" "skip" "batch" "arrive"
      "batch-start" "load" "deliver" "unload" "maintenance" "recovered" "cqt" "wafer" "sample"
      "trace" "piece"))))
