# python make_small.py isnet-general-use.onnx isnet-w8.onnx   (needs: onnx, numpy)
import sys
import numpy as np
import onnx
from onnx import helper, numpy_helper
# Weights stored in 8 bits per channel, calculated in normal precision
m=onnx.load(sys.argv[1]); g=m.graph
if m.opset_import[0].version<13: m=onnx.version_converter.convert_version(m,13); g=m.graph
new=[];nodes=[]
for t in g.initializer:
    a=numpy_helper.to_array(t)
    if a.dtype==np.float32 and a.ndim==4 and a.size>2000:
        s=np.abs(a).reshape(a.shape[0],-1).max(1)/127; s[s==0]=1
        q=np.clip(np.round(a/s[:,None,None,None]),-127,127).astype(np.int8)
        new+= [numpy_helper.from_array(q,t.name+'_q'),numpy_helper.from_array(s.astype(np.float32),t.name+'_s'),numpy_helper.from_array(np.zeros(len(s),np.int8),t.name+'_z')]
        nodes.append(helper.make_node('DequantizeLinear',[t.name+'_q',t.name+'_s',t.name+'_z'],[t.name],axis=0))
    else: new.append(t)
old=list(g.node); del g.node[:]; g.node.extend(nodes+old); del g.initializer[:]; g.initializer.extend(new)
first=g.output[0]; del g.output[:]; g.output.extend([first]); onnx.save(m,sys.argv[2])
