import onnx,numpy as np,os
from onnx import numpy_helper as H,helper
m=onnx.load("work/main.onnx"); g=m.graph; casts=[]
for t in list(g.initializer):
    if t.data_type==1 and len(t.raw_data)>4096:
        a=H.to_array(t)
        if np.abs(a[np.isfinite(a)]).max()>6e4: print("kept",t.name,a.shape); continue
        n=t.name; b=H.from_array(a.astype(np.float16),n+"_h"); g.initializer.remove(t); g.initializer.append(b)
        casts.append(helper.make_node("Cast",[n+"_h"],[n],to=1))
for c in reversed(casts): g.node.insert(0,c)
onnx.save(m,"work/main16.onnx"); print("fp16",os.path.getsize("work/main16.onnx"),len(casts))
