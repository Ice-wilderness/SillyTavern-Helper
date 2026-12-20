export const Schema = z.object({
  世界: z.object({
    当前时间: z.string().prefault('2023/07/03-14:00'),
    当前地点: z.string().prefault('县城街道'),
    剩余停留天数: z.coerce.number().transform(v => _.clamp(v, 0, 14)).prefault(14),
    南向北视角开关: z.boolean().prefault(false),
  }),
  夏晨曦: z.object({
    催眠程度: z.coerce.number().transform(v => _.clamp(v, 0, 100)).prefault(0),
    历史最高催眠程度: z.coerce.number().transform(v => _.clamp(v, 0, 100)).prefault(0),
    佩戴氧气面罩: z.boolean().prefault(false),
    贴有维持贴: z.boolean().prefault(false),
    本会话起始程度: z.coerce.number().transform(v => _.clamp(v, 0, 100)).prefault(0),
    累计按摩次数: z.coerce.number().transform(v => _.clamp(v, 0, 999)).prefault(0),
    当前服装: z
      .object({
        上身: z.string().prefault('浅色连衣裙'),
        下身: z.string().prefault('浅色连衣裙'),
      })
      .prefault({ 上身: '浅色连衣裙', 下身: '浅色连衣裙' }),
    身体状态: z
      .object({
        嘴巴: z.string().prefault('正常'),
        胸部: z.string().prefault('被贴身内衣包裹'),
        小穴: z.string().prefault('未经人事'),
      })
      .prefault({ 嘴巴: '正常', 胸部: '被贴身内衣包裹', 小穴: '未经人事' }),
    催眠暗示: z
      .record(
        z.string(),
        z.object({
          内容: z.string().prefault(''),
          写入程度: z.coerce.number().transform(v => _.clamp(v, 0, 100)).prefault(0),
        }),
      )
      .prefault({}),
  }),
  南向北: z.object({
    在场: z.boolean().prefault(true),
    当前位置: z.string().prefault('县城街道'),
    催眠暗示: z
      .record(
        z.string(),
        z.object({
          内容: z.string().prefault(''),
        }),
      )
      .prefault({}),
  }),
});

export type Schema = z.output<typeof Schema>;
