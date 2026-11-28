<?php
declare(strict_types=1);

/** Виды событий в activity_events (хранятся в БД). */
enum ActivityKind: string
{
    case TaskCreated = 'task_created';
    case CommentAdded = 'comment_added';
    case StatusChanged = 'status_changed';
    case TaskUpdated = 'task_updated';

    public function label(): string
    {
        return match ($this) {
            self::TaskCreated => 'Новая задача',
            self::CommentAdded => 'Комментарий',
            self::StatusChanged => 'Статус',
            self::TaskUpdated => 'Изменение',
        };
    }
}