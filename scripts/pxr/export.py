import torch,json,sys,numpy as np
import torch.nn.functional as F
_st=torch.stack
def stack(ts,dim=0):
    ts=list(ts); d=ts[0].dtype
    for t in ts[1:]: d=torch.promote_types(d,t.dtype)
    return _st([t.to(d) for t in ts],dim)
torch.stack=stack
import pxr_mahjong as pxr
from pxr_mahjong.play.engine import Buffers,Room
P=pxr.load(sys.argv[1] if len(sys.argv)>1 else "weights/v12.pt",device="cpu"); m=P.run.f.m
from pxr_mahjong.model.fast import FastPolicy,EVENT_KEYS,ROW_KEYS,GAME_KEYS
from pxr_mahjong.model.schedule import NMAX
with torch.no_grad(): f=FastPolicy(m.float(),torch.float32,1)
rd=f.rd; B=Buffers(Room(1,1,192,160)); spec={k:v for k,v in B.x.items()}
def ex(k,n=None):
    a=spec[k]; a=a[:n] if n else a
    return torch.zeros(a.shape,dtype=torch.float32 if a.dtype==np.float32 else torch.int32)
EV=["ctx","n_ci","n_kc","n_take_step"]+["e_"+k for k in EVENT_KEYS]+["e_write","e_win","e_tstep"]
EV=[k for k in EV if k in spec]
MA=[k for k in dict.fromkeys(ROW_KEYS+GAME_KEYS+("t_rows","t_dec","t_row","t_slot","t_eff")) if k in spec and k not in("rb","c_slots")]
class Start(torch.nn.Module):
    def __init__(s): super().__init__(); s.rd=rd
    def forward(s,ctx): return s.rd.start(ctx.long())
class Event(torch.nn.Module):
    def __init__(s): super().__init__(); s.rd=rd
    def forward(s,P,R,K,V,*a):
        x=dict(zip(EV,a)); x["e_row"]=torch.zeros(1,dtype=torch.int32)
        f.P,f.R,f.K,f.V=P.clone(),R.clone(),K.clone(),V.clone()
        f.event(x,slice(0,1),torch.zeros(1,dtype=torch.long),NMAX); return f.P,f.R,f.K,f.V
class Main(torch.nn.Module):
    def __init__(s): super().__init__(); s.rd=rd
    def forward(s,P,R,*a):
        x=dict(zip(MA,a)); z=torch.zeros(1,dtype=torch.int32); x["rb"]=z; x["c_slots"]=z
        f.P,f.R=P,R; keep={}
        orig=FastPolicy.read
        def read(xx,N): k,q=orig(f,xx,N); keep["k"]=k; return k,q
        f.read=read
        lg,tile,g,ew=f.main(x,NMAX); lg=torch.cat([lg,f.calls(x,tile,g,ew)],1)
        lg=torch.where(x["legal"]!=0,lg,torch.full_like(lg,-1e9)); h=keep["k"][0,1:]
        ten=torch.sigmoid(s.rd.ten(h.mean(1)).squeeze(-1)); w=torch.sigmoid(s.rd.wait(h).squeeze(-1))
        return torch.softmax(lg,-1)[0],ten,w,torch.softmax(s.rd.pay(h),-1)
st=lambda: (torch.zeros(1,*f.P.shape[1:]),torch.zeros(1,*f.R.shape[1:]),torch.zeros(1,*f.K.shape[1:]),torch.zeros(1,*f.V.shape[1:]))
if __name__=="__main__":
    ea=tuple(ex(k,1) for k in EV); ma=tuple(ex(k) for k in MA)
    k0=f.K[:1].clone(); v0=f.V[:1].clone()
    np.savez("work/init.npz",K=k0.numpy(),V=v0.numpy()); P0,R0,K0,V0=st()
    with torch.no_grad():
        for name,mod,args,ins,outs in (("start",Start(),(ex("ctx",1),),["ctx"],["P"]),
            ("event",Event(),(P0,R0,k0,v0,*ea),["P","R","K","V"]+EV,["P1","R1","K1","V1"]),
            ("main",Main(),(P0,R0,*ma),["P","R"]+MA,["p","ten","wait","pay"])):
            torch.onnx.export(mod.eval(),args,f"work/{name}.onnx",input_names=ins,output_names=outs,dynamo=True,external_data=False,opset_version=20,verbose=False)
            import os,onnx; o=onnx.load(f"work/{name}.onnx"); print(name,os.path.getsize(f"work/{name}.onnx"),[i.name for i in o.graph.input],len(o.graph.node))
    json.dump({"event":EV,"main":MA},open("work/inputs.json","w"))
