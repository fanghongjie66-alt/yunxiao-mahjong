// 云霄麻将 V1.0 — 规则配置
// 已确认规则写死在引擎中；未确认规则全部集中在这里，可在游戏「规则配置」里修改，改后下一局生效。
export const DEFAULT_CONFIG = {
  // —— 已确认 ——
  reservedTail: 14,          // 牌墙最后14张完全保留，正常摸牌与杠牌补牌都不能使用
  allowBuGang: false,        // 不允许补杠（只允许明杠、暗杠）
  // —— 未确认（独立配置项，默认值只是暂定，界面上明确标注「未确认」）——
  dealDirection: 'next',     // 发牌方向：next=按下家方向依次发 / prev=按上家方向
  wallCountDirection: 'next',// 数墩方向：next=从庄家方向按下家方向数 / prev=反向
  wallStackStart: 'right',   // 每面牌墙数墩起点：right=右手第一墩 / left=左手第一墩
  diceCountMode: 'inclusive',// 数墩方式：inclusive=数到第S墩为目标墩 / skip=跳过S墩，下一墩为目标
  indicatorStackBottom: 'tail', // 指示牌所在墩的下层牌位置：tail=牌墙尾部 / next=紧接目标墩之后摸
  kongPongCompetition: 'nearest', // 明杠/碰多人竞争（实际牌数上极难发生）：nearest=下家方向最近 / farthest=最远
  kongInsufficient: 'drawGame',   // 杠牌时可补牌不足：drawGame=判定流局 / forbidKong=不允许杠
  baiMappingScope: 'huOnly',      // 白板映射金牌面的适用范围：huOnly=仅普通胡牌 / huAndMeld=也可用于吃碰杠
};

export const CONFIG_LABELS = {
  dealDirection: { label: '发牌方向', unconfirmed: true, options: { next: '按下家方向（暂定）', prev: '按上家方向' } },
  wallCountDirection: { label: '双骰数墩方向', unconfirmed: true, options: { next: '庄家起按下家方向（暂定）', prev: '庄家起按上家方向' } },
  wallStackStart: { label: '每面牌墙数墩起点', unconfirmed: true, options: { right: '右手第一墩（暂定）', left: '左手第一墩' } },
  diceCountMode: { label: '数墩边界', unconfirmed: true, options: { inclusive: '数到第S墩取牌（暂定）', skip: '跳过S墩取下一墩' } },
  indicatorStackBottom: { label: '指示牌墩下层牌位置', unconfirmed: true, options: { tail: '放到牌墙尾部（暂定）', next: '紧接目标墩之后' } },
  kongPongCompetition: { label: '明杠/碰多人竞争', unconfirmed: true, options: { nearest: '下家方向最近者（暂定）', farthest: '下家方向最远者' } },
  kongInsufficient: { label: '杠牌补牌不足时', unconfirmed: true, options: { drawGame: '判定流局（暂定）', forbidKong: '不允许杠牌' } },
  baiMappingScope: { label: '白板映射适用范围', unconfirmed: true, options: { huOnly: '仅普通胡牌（暂定）', huAndMeld: '胡牌+吃碰杠' } },
};
