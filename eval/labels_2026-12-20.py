# Hand labels by the analyst (Claude acting as Comms analyst), made before seeing any rule or LLM output.
# 1 = should reach the brief or live lane for Media.net leadership, 2 = must see, 0 = not relevant.
# Set A: every item in the first third of the hash-sorted feed dump (a random sample across all sources).
A0 = """100dmz0 1077wjn 10bsdeq 10e1ni2 10jzt82 1135lcr 116ab1 11bt5vb 11g5wmd 11k5bm0 11q77dc 11ud9hr 11wh6ym 1204gwe 122ykiv 124w19n 127adg2
1283wvh 12b8r6e 12c5rio 12ev5aq 12ohulj 12qwz9r 130bxpu 13h5kc9 13i134u 13pas1x 13vq2mk 13xc08i 140w6t6 14ghcmi 14j4qp6 14o1f99 150sqlj 15duf5l
15dwtk9 15je3m5 15u7wus 15u9csu 15ub2d9 15xeoqu 161xb7d 1634ias 166l2w8 16m5tgj 16ol5au 16r0m40 16v34x6 16zgel2 17023dz 172et4r 17adrh 17g2uju
17jgsyx 17q3gwm 17twaze 17voahv 17yesup 183sfk0 1911jek 19kkc4a 19qbhu8 19ugy5n 19w7ddg 1a4faf3 1a88fl1 1acmgeq 1ae5vol 1af76bh 1aocshe 1aw54dx
1ba7rgc 1bazajm 1bbiipn 1bedk3k 1bfic91 1bt7ggk 1bwked4 1by6ixd 1cc6ejn 1cdixzg 1cjynae 1csbkhl 1cvlsw8 1czkamz 1d1dwxr 1d3unb7 1dgz3i2 1doy8nr
1duggmy 1dy4419 1dz64vn 1dzszom 1e040ph 1e5h4gk 1eaotmu 1egs20w 1eh97z5 1ejjf22 1elqpwq 1em33ub 1eni1q 1ex7u7m 1ezyu9z 1f5wkcd 1fpy3u3 1fqknp0
1fv8lgy 1gdoz2r 1gp137e 1gsobqs 1h0jps9 1hax53s 1henzos 1hp11gm 1hs87ii 1i2pien 1icknzj 1ictbau 1ihncjs 1ii55bf 1ijkhgp 1iq666x 1ivsvy6 1ixj7qc
1j4sy21 1j6bffd 1jhiod0 1jrkxu1 1jth8dr 1k0idap 1k83tf7 1kfwfie 1kgfq10 1kz8h4c 1l86svh""".split()
A1 = "112msoy 16igvn2 1a9vkr1 1d2xfu8 1dzsvpm 1g6nlqd 1gdg6m4 1gsmxal 1k2nsi7".split()
# Set B: every trade-press or primary-source item in the rest of the dump (enriched for positives).
B0 = """1lfklen 1lpcqoc 1lqz1pf 1m8x988 1mhk1sw 1n01t6d 1o3mn7x 1oakskv 1ojwo25 1orijv8 1prt18z 1ptncgj 1pu84fv 1q5iks6 1qg436i 1qjhcvb 1ql43yd
1qw5pwk 1r11ubf 1rtlosv 1rwjuco 1s1nc6a 1so5hzi 1szmzj0 1tjl69k 1tx1b6z 1u0hlul 1u19yg1 1u4c7og 1uf8yhv 1v78qb8 1vmbri4 1w1cek3 1xj35zj 1y3vur6
1y6byav 1yfarqv 1ypagzh 3mo1bg 49ez5u 49mm3o 4fo02v 5fmv4z 6cos56 77u6hb 7842tv 839adj 8ba3xj 8desm6 8gp4sa 8zcsvc 97svpv 98rk1v 9nd19r 9z8ddq
a2k78f abrsk7 az1kqm b0mxb1 b75ng5 b84tfz b9pfk3 bccgzi bi4f4y biit83 by1rjg c23miw cc387v chxtff d4601s dbzs0b dlzdpa e048o5 e230ev e9pn0l egxi2
eh7u5l ep2pth eq0xz5 eqg6w4 f00jo4 fa05d3 fd3pau fgc3ia fojkeh g5t6ug g9ddmm ga9mty ghtomk gz5h6t gzu4rg h9tqgf hctlh1 i40jom i7qhgt ir2j44 j403v9
joaldi jxphdb k7whi4 kff7tg kpnmtp l4aneh lbsus6 lhjt3w lke5pd mgxii1 mmbghp mtgrpj mua2n5 ocv6cf oi3dld pbp212 pkxml7 pwfkl7 px8v6p q37zli r05ndd
r0zy47 r208db rax7w0 rcoqm rp4i7u s75ymp srsz4z sz5jva t6fbwy tpqzo1 tvyajq txkt6q u38kz1 u7tqn9 uh93lh vckp1x wccwo8 wj77l9 xgjmx3 xngkp2 yhzogt ypuxq4 zjnfoq""".split()
B1 = "1qof82a 1vrica8 1vz3e1t 9fl6up enejri gbhr4x i8r4pv kr3dzn p2z7tt t1tsyr".split()
B2 = ["xunqyz"]
labels = {**{i: 0 for i in A0 + B0}, **{i: 1 for i in A1 + B1}, **{i: 2 for i in B2}}
setA = set(A0 + A1); setB = set(B0 + B1 + B2)
if __name__ == '__main__':
    print(len(A0), len(A1), len(B0), len(B1), len(labels), sum(1 for v in labels.values() if v))
    print(','.join(f'{k}:{v}' for k, v in sorted(labels.items())))
