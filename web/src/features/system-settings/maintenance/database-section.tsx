/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useId } from 'react'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { api } from '@/lib/api'

import { DatabaseManagement } from '../../../../shared/database-management'
import type { DatabaseHost, Tab } from '../../../../shared/database-management/host'

const variants = { primary: 'default', danger: 'destructive' } as const

const host: DatabaseHost = {
  request: (options) => api.request(options),
  success: (message) => toast.success(message),
  error: (message) => toast.error(message),
  Card: (props) => (
    <Card>
      <CardContent className='dbm-stack'>{props.children}</CardContent>
    </Card>
  ),
  Button: (props) => (
    <Button
      type='button'
      variant={props.kind ? variants[props.kind] : 'outline'}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      {props.children}
    </Button>
  ),
  Field: function DatabaseField(props) {
    const id = useId()
    return (
      <Field data-invalid={props.invalid}>
        <FieldLabel htmlFor={id}>{props.label}</FieldLabel>
        <Input
          id={id}
          type={props.type || 'text'}
          autoComplete={props.type === 'password' ? 'new-password' : 'off'}
          min={props.min}
          max={props.max}
          aria-invalid={props.invalid}
          disabled={props.disabled}
          placeholder={props.placeholder}
          value={props.value}
          onChange={(event) => props.onChange(event.target.value)}
        />
      </Field>
    )
  },
  Switch: (props) => (
    <Switch
      aria-label={props.label}
      checked={props.checked}
      disabled={props.disabled}
      onCheckedChange={props.onChange}
    />
  ),
  Tabs: (props) => (
    <Tabs value={props.value} onValueChange={(value) => props.onChange(value as Tab)}>
      <div className='overflow-x-auto py-1'>
        <TabsList aria-label={props.label}>
          {props.options.map((option) => (
            <TabsTrigger value={option.value} key={option.value}>{option.label}</TabsTrigger>
          ))}
        </TabsList>
      </div>
      {props.options.map((option) => (
        <TabsContent key={option.value} value={option.value} className='min-w-0'>
          {option.value === props.value && props.children}
        </TabsContent>
      ))}
    </Tabs>
  ),
  Table: (props) => (
    <Table>
      <TableHeader>
        <TableRow>
          {props.headings.map((title) => <TableHead key={title}>{title}</TableHead>)}
        </TableRow>
      </TableHeader>
      <TableBody>
        {props.rows.map((row) => (
          <TableRow key={row.key}>
            {row.cells.map((value, index) => <TableCell key={props.headings[index]}>{value}</TableCell>)}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  ),
  Confirm: (props) => (
    <ConfirmDialog
      open
      destructive
      title={props.title}
      desc={props.description}
      confirmText={props.confirmText}
      onOpenChange={(open) => { if (!open) props.onCancel() }}
      handleConfirm={props.onConfirm}
    />
  ),
}

export default function DatabaseSection() {
  return <DatabaseManagement host={host} />
}
