# Generates the JS-vs-Python parity fixture (legal actions with duplicates, x_no_action, z) from the
# official DouZero env. Run from /workspace/work/douzero-research (needs DouZero/ on sys.path).
import sys, json, gzip, numpy as np, random
sys.path.insert(0,'DouZero')
from douzero.env.game import GameEnv
from douzero.env.env import get_obs
POS=['landlord','landlord_up','landlord_down']
out=[]
bits=lambda a:''.join('1' if v else '0' for v in a)
class R:
    def __init__(s,pos): s.pos=pos
    def act(s,info):
        obs=get_obs(info)
        out.append(dict(pos=s.pos,hand=info.player_hand_cards[:],seq=[list(a) for a in info.card_play_action_seq],
          legal=[list(a) for a in info.legal_actions], x=bits(obs['x_no_action'].tolist()), z=bits(obs['z'].flatten().tolist()),
          bomb=info.bomb_num))
        la=info.legal_actions
        if random.random()<0.5: return max(la,key=len)
        return random.choice(la)
N=int(sys.argv[1]); random.seed(7); np.random.seed(7)
deals=[]
for g in range(N):
    deck=[i for i in range(3,15) for _ in range(4)]+[17]*4+[20,30]; np.random.shuffle(deck)
    d={'landlord':sorted(deck[:20]),'landlord_up':sorted(deck[20:37]),'landlord_down':sorted(deck[37:54]),'three_landlord_cards':sorted(deck[17:20])}
    deals.append({k:list(v) for k,v in d.items()})
    start=len(out)
    env=GameEnv({p:R(p) for p in POS}); env.card_play_init({k:list(v) for k,v in d.items()})
    while not env.game_over: env.step()
    deals[-1]['moves']=[s for s in env.card_play_action_seq]
    deals[-1]['states']=[start,len(out)]
json.dump(dict(deals=deals,states=out),gzip.open(sys.argv[2],'wt'))
print(len(out),'states; max legal',max(len(o['legal']) for o in out))
