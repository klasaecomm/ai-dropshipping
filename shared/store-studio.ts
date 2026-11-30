import {z} from 'zod';
const position=z.number().finite().min(-100000).max(1000000);
export const storeTargetSchema=z.object({
 selector:z.string().min(1).max(1500),tag:z.string().max(40),text:z.string().max(1200),
 viewport:z.object({width:position,height:position}),scroll:z.object({x:position,y:position}),
 rect:z.object({x:position,y:position,width:position,height:position}),point:z.object({x:position,y:position}),
}).strict();
export type StoreTarget=z.infer<typeof storeTargetSchema>;
