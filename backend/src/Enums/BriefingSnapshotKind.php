<?php
declare(strict_types=1);

/** Виды закреплённых строк брифа (в БД не пишутся). */
enum BriefingSnapshotKind: string
{
    case Blocked = 'blocked';
    case Overdue = 'overdue';

    public function label(): string
    {
        return match ($this) {
            self::Blocked => 'Заблокирована',
            self::Overdue => 'Просрочена',
        };
    }
}