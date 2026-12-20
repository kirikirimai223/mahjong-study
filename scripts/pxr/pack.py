import json,struct,hashlib,sys
p={"start":"work/start.onnx","event":"work/event.onnx","main":"work/main16.onnx","init":"web/init.bin"}; h={};b=b""
for k,f in p.items(): d=open(f,"rb").read(); h[k]=[len(b),len(d)]; b+=d
j=json.dumps(h).encode(); o=struct.pack("<I",len(j))+j+b; open(sys.argv[1],"wb").write(o); print(len(o),hashlib.sha256(o).hexdigest())
