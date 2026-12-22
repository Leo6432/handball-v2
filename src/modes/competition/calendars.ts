/**
 * Official calendars of the season 2026-27, as published on 22 December 2026 (LNH, HBL, EHF). They are used when the database holds no
 * fixtures and when all the clubs are there.
 *
 * One line per round: first day, then the matches. 'ab2' = club a receives club b two days after the first day. Postponed matches are
 * given back to their round.
 */
import { addDays } from './calendar';
import type { RealMatch } from './calendar';

interface Packed { clubs: string[]; rounds: string[]; }

const PACKED: Record<string, Packed> = {
  /** first half of the season; the order of the return matches had not been collected */
  starligue: {
    clubs: [
      'psg', 'nantes', 'montpellier', 'limoges', 'chambery', 'saint-raphael', 'toulouse', 'tremblay', 'aix', 'cesson-rennes', 'nimes',
      'selestat', 'dunkerque', 'chartres', 'saran', 'caen',
    ],
    rounds: [
      '2026-09-04 cn df ea jk hb1 il1 og1 pm2',
      '2026-09-10 do fm1 gp1 kc1 le1 nh1 aj2 bi2',
      '2026-09-17 gl hf1 me1 ok1 pd1 ji2 an3 cb3',
      '2026-09-25 da eh fo ip km lc nj bg2',
      '2026-10-01 oa hl1 pf1 ce2 jd2 mb2 gn3 ki3',
      '2026-10-08 io fj1 ne1 ag2 dk2 bp3 hc3 lm3',
      '2026-10-16 gf jl kh mn ob1 pa1 cd2 ei2',
      '2026-10-23 dm hj ig lp nk be1 co2 fa2',
      '2026-10-30 ef gd kl mi oh pn jb1 ac2',
      '2026-11-13 cm ek hp jg lo nd bf1 ia2',
      '2026-11-19 mj pk fn1 bl2 di2 oe2 ah3 gc3',
      '2026-11-27 cj ed lf ni hg1 kb1 ma2 op2',
      '2026-12-03 gm jo dh1 nb1 pe1 fk2 al3 ic3',
      '2026-12-11 cp ej if ld mh on kg1 ba2',
      '2026-12-22 bd fc ge hi mo ak1 nl1 pj1',
    ],
  },
  /** whole season; the days of the rounds from April on were not confirmed yet */
  hbl: {
    clubs: [
      'magdeburg', 'fuchse-berlin', 'flensburg', 'gummersbach', 'lemgo', 'kiel', 'melsungen', 'rhein-neckar-lowen', 'goppingen', 'hamburg',
      'hannover-burgdorf', 'stuttgart', 'bergischer-hc', 'eisenach', 'erlangen', 'wetzlar', 'balingen-weilstetten', 'bietigheim',
    ],
    rounds: [
      '2026-08-27 bg fe cn1 lm1 io2 da3 kh3 pr3 qj3',
      '2026-09-02 gi hd jl mc ok ab1 ep1 nq1 rf1',
      '2026-09-05 co dg kj mh if1 lb1 qa1 re1 pn2',
      '2026-09-10 ec nr hq1 fk2 ap3 bd3 gl3 ji3 om3',
      '2026-09-17 ih nf1 ql1 rk2 cj3 eo3 ga3 mb3 pd3',
      '2026-09-26 ar fc hg dm1 jp1 ki1 bq2 le2 on2',
      '2026-10-01 ej nl ph1 qm1 ci2 fd2 gk2 rb2 ao3',
      '2026-10-08 hn lp kc1 ir2 be3 dq3 fj3 ma3 og3',
      '2026-10-15 fh po nd1 gm2 rj2 al3 cb3 ei3 qk4',
      '2026-10-22 lr in1 ke1 of2 qg2 bp3 dc3 ha3 mj3',
      '2026-10-29 cq id jh1 ro1 ea2 fl2 km2 nb3 pg3',
      '2026-11-14 bf he mn oj qp ac1 dk1 gr1 li1',
      '2026-11-20 kl oq ed1 ng1 rm1 ch2 fp2 ib2 ja2',
      '2026-11-26 qe do1 mf1 pi1 hr2 an3 gj3 lc3 bk4',
      '2026-12-04 rd cg1 fq1 ob1 em2 hl2 ia2 jn2 kp2',
      '2026-12-10 af ho mi qr1 nk2 bj3 dl3 ge3 pc3',
      '2026-12-19 fg hb iq jd en1 ka1 lo1 pm1 rc1',
      '2026-12-22 db fi jk np oa cm1 er1 gh1 lq1',
      '2027-02-11 hj pe rl1 dn2 mo2 ag3 bc3 kf3 qi3',
      '2027-02-18 ek hm1 op1 fr2 ic2 jb2 na2 gq3 ld3',
      '2027-02-25 kn cl1 me1 di2 pj2 qf2 ah3 bo3 rg3',
      '2027-03-04 hp lk ie1 md1 gb2 nc2 or2 fa3 jq3',
      '2027-03-18 bm il qo cp1 nj1 ef2 kg2 rh2 ad3',
      '2027-03-25 je dr2 gn2 pq2 ba3 hc3 lf3 mk3 oi3',
      '2027-04-01 el qh1 cd2 jf2 no2 rp2 am3 ig4 kb4',
      '2027-04-15 ai br de hf jc mg ol pk qn',
      '2027-04-22 ca eb fo gp im kd lj nh rq',
      '2027-04-29 ak bn df hi jg mr oe pl qc',
      '2027-05-13 ck eq fb gd ip jr la nm oh',
      '2027-05-16 ae bi dj gc ko lh mq pf rn',
      '2027-05-26 cr eh fn ik jm lg od pa qb',
      '2027-05-29 aj bh cf dp go kq ml ne ri',
      '2027-06-02 eg fm hk ij ln oc pb qd ra',
      '2027-06-06 aq bl ce dh gf jo kr mp ni',
    ],
  },
  /** group phase; groups A to F, four clubs each */
  ehfcl: {
    clubs: [
      'veszprem', 'fuchse-berlin', 'porto', 'partizan', 'plock', 'melsungen', 'nantes', 'vardar', 'psg', 'aalborg', 'zagreb', 'celje',
      'sporting', 'gog', 'szeged', 'kristianstad', 'barca', 'sah-aarhus', 'dinamo-bucuresti', 'montpellier', 'magdeburg', 'kielce',
      'kolstad', 'kriens-luzern',
    ],
    rounds: [
      '2026-09-09 ac ge ji kl qr uw vx db1 fh1 mn1 op1 st1',
      '2026-09-16 ba hg ik no pm wv cd1 ef1 lj1 rs1 tq1 xu1',
      '2026-10-07 da il pn vu xw bc1 fg1 he1 kj1 qs1 rt1 om3',
      '2026-10-14 ad eh gf jk li uv wx cb1 mo1 np1 sq1 tr1',
      '2026-10-21 ab dc gh jl ki sr xv fe1 mp1 on1 qt1 wu1',
      '2026-10-28 ca eg hf ij lk ux vw bd1 nm1 po1 rq1 ts1',
    ],
  },
};

/** fixtures of a league of the real season, empty when they are not known for these teams */
export function officialMatches(league: string, teams: readonly string[]): RealMatch[] {
  const packed = PACKED[league];
  if (!packed || packed.clubs.some((c) => !teams.includes(c))) return [];
  const club = (letter: string) => packed.clubs[letter.charCodeAt(0) - 97];
  return packed.rounds.flatMap((line, i) => {
    const [first, ...matches] = line.split(' ');
    return matches.map((m) => ({ round: i + 1, home: club(m[0]), away: club(m[1]), date: addDays(first, Number(m[2] ?? 0)) }));
  });
}
