type Props = {
  icon: string;
  title: string;
  description: string;
  onClick?: () => void;
  active?: boolean;
};

export default function ToolCard({
  icon,
  title,
  description,
  onClick,
  active,
}: Props) {
  return (
    <div
      className={`tool-card ${active ? "active" : ""} ${onClick ? "clickable" : ""}`}
      onClick={onClick}
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      style={{ cursor: onClick ? "pointer" : "default" }}
    >
      <div className="tool-icon">{icon}</div>
      <h3>{title}</h3>
      <p>{description}</p>
    </div>
  );
}
