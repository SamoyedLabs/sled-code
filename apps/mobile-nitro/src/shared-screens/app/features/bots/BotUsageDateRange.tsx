import { DatePicker } from "../../../host/DatePicker.tsx";
import { useGT } from "../../../host/gt-react-native.tsx";
import { Text } from "../../../host/react-native/Text.tsx";
import { View } from "../../../host/react-native/View.tsx";

function DayRow(props: {
  readonly label: string;
  readonly day: Date;
  readonly today: Date;
  readonly onChange: (day: Date) => void;
}) {
  return (
    <View className="min-h-11 flex-row items-center justify-between gap-3">
      <Text className="flex-1 text-base text-foreground">{props.label}</Text>
      <DatePicker
        mode="date"
        value={props.day}
        maximum={props.today}
        accessibilityLabel={props.label}
        layout={{ width: 140, height: 36 }}
        onChange={props.onChange}
      />
    </View>
  );
}

export function BotUsageDateRange(props: {
  readonly start: Date;
  readonly end: Date;
  readonly today: Date;
  readonly onStart: (day: Date) => void;
  readonly onEnd: (day: Date) => void;
}) {
  const gt = useGT();
  return (
    <View className="gap-3">
      <DayRow
        label={gt`Start date`}
        day={props.start}
        today={props.today}
        onChange={props.onStart}
      />
      <DayRow label={gt`End date`} day={props.end} today={props.today} onChange={props.onEnd} />
    </View>
  );
}
